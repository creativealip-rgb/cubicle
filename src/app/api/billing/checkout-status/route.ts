import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { pakasirPayments, workspaceMembers } from "@/db/schema";
import { enforceRateLimitResponse } from "@/lib/distributed-rate-limit";
import { getWorkspaceForCurrentUser } from "@/lib/workspace";
import { mapCheckoutStatus } from "@/lib/billing-checkout-status";
import { isKlikQrisConfigured } from "@/lib/klikqris";
import { processPakasirPayment } from "@/lib/pakasir-sync";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = await enforceRateLimitResponse(request, "billing:checkout-status", { limit: 60, windowSec: 60 });
  if (limited) return limited;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const orderId = new URL(request.url).searchParams.get("orderId")?.trim();
  if (!orderId) {
    return NextResponse.json({ error: "orderId wajib diisi" }, { status: 400 });
  }

  const activeWsId = await getWorkspaceForCurrentUser();
  const [member] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.userId, session.user.id),
        eq(workspaceMembers.workspaceId, activeWsId),
      ),
    )
    .limit(1);

  if (member?.role !== "owner") {
    return NextResponse.json({ error: "Hanya pemilik workspace yang dapat memeriksa status pembayaran." }, { status: 403 });
  }

  const [payment] = await db
    .select({
      id: pakasirPayments.id,
      orderId: pakasirPayments.orderId,
      status: pakasirPayments.status,
      amount: pakasirPayments.amount,
      paidAt: pakasirPayments.paidAt,
    })
    .from(pakasirPayments)
    .where(
      and(
        eq(pakasirPayments.orderId, orderId),
        eq(pakasirPayments.workspaceId, activeWsId),
      ),
    )
    .limit(1);

  if (!payment) {
    return NextResponse.json({ error: "Pembayaran tidak ditemukan" }, { status: 404 });
  }

  if (payment.status === "pending" && isKlikQrisConfigured()) {
    try {
      await processPakasirPayment(payment.id);
    } catch (err) {
      console.error("[billing/checkout-status] KlikQRIS sync failed:", err);
    }
  }

  const [updated] = await db
    .select({
      orderId: pakasirPayments.orderId,
      status: pakasirPayments.status,
      amount: pakasirPayments.amount,
      paidAt: pakasirPayments.paidAt,
    })
    .from(pakasirPayments)
    .where(
      and(
        eq(pakasirPayments.id, payment.id),
        eq(pakasirPayments.workspaceId, activeWsId),
      ),
    )
    .limit(1);

  if (!updated) {
    return NextResponse.json({ error: "Pembayaran tidak ditemukan" }, { status: 404 });
  }

  return NextResponse.json({
    ok: true,
    data: {
      orderId: updated.orderId,
      status: mapCheckoutStatus(updated.status),
      amount: updated.amount,
      paidAt: updated.paidAt,
    },
  });
}
