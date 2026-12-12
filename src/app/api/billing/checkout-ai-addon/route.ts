import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { pakasirPayments, users, workspaceMembers } from "@/db/schema";
import { createKlikQrisTransaction, isKlikQrisConfigured } from "@/lib/klikqris";
import { assertSameOrigin } from "@/lib/same-origin";
import { getEffectivePlan } from "@/lib/plan";
import { getWorkspaceForCurrentUser } from "@/lib/workspace";
import { AI_REQUESTS_ADDONS, isAiRequestsAddonKey, type AiRequestsAddonKey } from "@/lib/billing-plans";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    assertSameOrigin(request, {
      appUrl: process.env.NEXT_PUBLIC_APP_URL,
      devOrigin: "https://dev.cubiqlo.com",
    });
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (!isKlikQrisConfigured()) {
    return NextResponse.json({ error: "KlikQRIS belum dikonfigurasi" }, { status: 503 });
  }

  const userId = session.user.id;
  const user = await db
    .select({
      id: users.id,
      plan: users.plan,
      planExpiresAt: users.planExpiresAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .then((r) => r[0] ?? null);

  if (!user) {
    return NextResponse.json({ error: "User tidak ditemukan" }, { status: 404 });
  }

  const effectivePlan = getEffectivePlan(user.plan, user.planExpiresAt);
  const workspaceId = await getWorkspaceForCurrentUser();

  const [membership] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .limit(1);

  if (!membership || membership.role !== "owner") {
    return NextResponse.json(
      { error: "Hanya workspace owner yang dapat membeli add-on." },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { tier?: unknown };
  const rawTier = body?.tier ?? 1000;
  const tier: AiRequestsAddonKey = isAiRequestsAddonKey(rawTier) ? (Number(rawTier) as AiRequestsAddonKey) : 1000;
  const selectedAddon = AI_REQUESTS_ADDONS[tier] ?? AI_REQUESTS_ADDONS[1000];
  const amount = selectedAddon.amount;
  const shortWs = workspaceId.replace(/-/g, "").slice(0, 10).toUpperCase();
  const orderId = `CUB-${shortWs}-AI${tier}-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`;
  const keterangan = `Koobikel AI +${tier} req/bln`;

  try {
    const payment = await createKlikQrisTransaction({ orderId, amount, keterangan });

    await db.insert(pakasirPayments).values({
      workspaceId,
      orderId,
      plan: effectivePlan === "free" ? "solo" : (effectivePlan as "solo" | "team"),
      billingPeriod: "yearly",
      paymentType: "ai_addon",
      entitlementRef: `ai_${tier}`,
      amount: String(amount),
      status: "pending",
      paymentMethod: "KLIKQRIS",
      rawPayload: payment,
    });

    return NextResponse.json({
      success: true,
      data: {
        orderId,
        addon: `ai_${tier}`,
        amount,
        requestsQuota: selectedAddon.requestsQuota,
        amountUniq: payment.amount_uniq,
        totalAmount: payment.total_amount,
        qrisImage: payment.qris_image,
        qrisUrl: payment.qris_url,
        expiredAt: payment.expired_at_iso ?? payment.expired_at,
        description: keterangan,
        paymentUrl: payment.direct_url,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal membuat pembayaran" },
      { status: 502 },
    );
  }
}
