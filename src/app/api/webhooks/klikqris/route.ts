import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { pakasirPayments } from "@/db/schema";
import {
  extractKlikQrisSignature,
  getKlikQrisTransactionStatus,
  parseKlikQrisTimestamp,
  verifyKlikQrisSignature,
} from "@/lib/klikqris";
import { enforceRateLimitResponse } from "@/lib/distributed-rate-limit";
import { activateCompletedPakasirPayment } from "@/lib/pakasir-sync";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function mergeRawPayload(existing: unknown, update: Record<string, unknown>): Record<string, unknown> {
  const base = asRecord(existing);
  return base ? { ...base, ...update } : update;
}

export async function POST(request: Request) {
  const limited = await enforceRateLimitResponse(request, "webhook:klikqris", { limit: 120, windowSec: 60 });
  if (limited) return limited;

  const rawBody = await request.json().catch(() => null);
  const body = asRecord(rawBody);
  if (!body) {
    return NextResponse.json({ error: "Invalid webhook" }, { status: 400 });
  }

  const nested = asRecord(body.data);
  const payload = nested ?? body;

  const orderId = asString(payload.order_id) ?? asString(body.order_id);
  if (!orderId) {
    return NextResponse.json({ error: "Missing order_id" }, { status: 400 });
  }

  const receivedSignature = asString(payload.signature) ?? asString(body.signature);
  const receivedAmountRaw = payload.amount ?? payload.amount_request ?? body.amount;
  const paymentDateStr =
    asString(payload.payment_date) ??
    asString(payload.paid_at) ??
    asString(body.payment_date) ??
    asString(body.paid_at);

  const [payment] = await db
    .select()
    .from(pakasirPayments)
    .where(eq(pakasirPayments.orderId, orderId))
    .limit(1);

  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  if (payment.status === "completed") {
    return NextResponse.json({ ok: true, idempotent: true });
  }

  const storedSig = extractKlikQrisSignature(payment.rawPayload);
  if (storedSig && receivedSignature && !verifyKlikQrisSignature(storedSig, receivedSignature)) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  const amount = Math.round(Number(payment.amount));
  if (receivedAmountRaw !== undefined && receivedAmountRaw !== null && receivedAmountRaw !== "") {
    const parsedAmount = Number(receivedAmountRaw);
    if (!Number.isFinite(parsedAmount) || Math.round(parsedAmount) !== amount) {
      return NextResponse.json({ error: "Amount mismatch" }, { status: 400 });
    }
  }

  // Fail-closed verification: re-fetch the authoritative transaction status
  // from KlikQRIS instead of trusting the incoming webhook body alone.
  const detail = await getKlikQrisTransactionStatus({ orderId: payment.orderId });
  const verified = detail.transaction;
  if (verified.order_id !== payment.orderId || Math.round(verified.amount) !== amount) {
    return NextResponse.json({ error: "Provider transaction mismatch" }, { status: 400 });
  }
  if (storedSig && verified.signature && !verifyKlikQrisSignature(storedSig, verified.signature)) {
    return NextResponse.json({ error: "Provider signature mismatch" }, { status: 400 });
  }

  const verifiedStatus = verified.status;
  if (!verifiedStatus) {
    await db
      .update(pakasirPayments)
      .set({
        rawPayload: mergeRawPayload(payment.rawPayload, { webhook: body, verified: verified.raw }),
        updatedAt: new Date(),
      })
      .where(eq(pakasirPayments.id, payment.id));
    return NextResponse.json({ error: "Unverified transaction" }, { status: 402 });
  }

  if (verifiedStatus === "expired") {
    await db
      .update(pakasirPayments)
      .set({
        status: "expired",
        rawPayload: mergeRawPayload(payment.rawPayload, { webhook: body, verified: verified.raw }),
        updatedAt: new Date(),
      })
      .where(and(eq(pakasirPayments.id, payment.id), eq(pakasirPayments.status, "pending")));
    return NextResponse.json({ ok: true, expired: true });
  }

  if (verifiedStatus !== "completed") {
    await db
      .update(pakasirPayments)
      .set({
        rawPayload: mergeRawPayload(payment.rawPayload, { webhook: body, verified: verified.raw }),
        updatedAt: new Date(),
      })
      .where(eq(pakasirPayments.id, payment.id));
    return NextResponse.json({ ok: true, ignored: true, status: verifiedStatus });
  }

  const parsedPaidAt = parseKlikQrisTimestamp(verified.paid_at ?? paymentDateStr, verified.created_at);
  const parsedExpiredAt = parseKlikQrisTimestamp(verified.expired_at, verified.created_at);
  if (
    parsedExpiredAt &&
    ((parsedPaidAt && parsedPaidAt.getTime() > parsedExpiredAt.getTime()) ||
      (!parsedPaidAt && parsedExpiredAt.getTime() <= Date.now()))
  ) {
    await db
      .update(pakasirPayments)
      .set({
        status: "expired",
        rawPayload: mergeRawPayload(payment.rawPayload, { webhook: body, verified: verified.raw }),
        updatedAt: new Date(),
      })
      .where(and(eq(pakasirPayments.id, payment.id), eq(pakasirPayments.status, "pending")));
    return NextResponse.json({ ok: true, expired: true });
  }

  const paidAt = parsedPaidAt ?? new Date();
  if (Number.isNaN(paidAt.getTime())) {
    return NextResponse.json({ error: "Invalid completion time" }, { status: 400 });
  }

  const result = await activateCompletedPakasirPayment(payment.id, {
    orderId: payment.orderId,
    amount,
    paidAt,
    rawPayload: mergeRawPayload(payment.rawPayload, { webhook: body, verified: verified.raw }),
  });

  if (result.kind === "not_found") {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }
  if (result.kind === "mismatch") {
    return NextResponse.json({ error: "Payment mismatch" }, { status: 400 });
  }
  if (result.kind === "owner_not_found") {
    return NextResponse.json({ error: "Workspace owner not found" }, { status: 409 });
  }
  if (result.kind === "idempotent") {
    return NextResponse.json({ ok: true, idempotent: true });
  }
  if (result.kind === "ignored") {
    return NextResponse.json({ ok: true, ignored: true, status: result.status });
  }
  if (result.kind === "addon_activated") {
    return NextResponse.json({ ok: true, activated: true, entitlementId: result.entitlementId });
  }
  return NextResponse.json({ ok: true, activated: true, plan: result.plan });
}

export async function GET() {
  return NextResponse.json({ ok: true, provider: "klikqris" });
}
