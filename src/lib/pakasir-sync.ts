import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { pakasirPayments, users, workspaces, subscriptionEvents } from "@/db/schema";
import {
  extractKlikQrisSignature,
  getKlikQrisTransactionStatus,
  parseKlikQrisTimestamp,
  verifyKlikQrisSignature,
} from "@/lib/klikqris";
import { getPeriodExpiry } from "@/lib/billing-plans";
import { getEffectivePlan } from "@/lib/plan";
import { activateExtraWorkspaceEntitlementTx } from "@/lib/extra-workspace";
import { activateStorageAddonTx } from "@/lib/storage-addons";

// Tier order for activation safety: a payment may only ever RAISE the user's
// effective tier (or renew the same one). Lower-tier payments completing late
// must never overwrite a currently effective higher plan.
const PLAN_RANK: Record<string, number> = { free: 0, solo: 1, team: 2 };
const STALE_PENDING_MS = 24 * 60 * 60 * 1000;

function isProviderMissingOrHtmlError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes("KlikQRIS status HTTP 404")
    || message.includes("Transaction not found")
    || message.includes("Pakasir detail HTTP 404")
    || message.includes("Transaksi tidak ditemukan")
    || message.includes("Unexpected token '<'");
}

function mergeRawPayload(existing: unknown, update: Record<string, unknown>): Record<string, unknown> {
  if (existing && typeof existing === "object" && !Array.isArray(existing)) {
    return { ...(existing as Record<string, unknown>), ...update };
  }
  return update;
}

async function expireStalePendingPakasirPayment(paymentId: string) {
  const updated = await db
    .update(pakasirPayments)
    .set({ status: "expired", updatedAt: new Date() })
    .where(and(
      eq(pakasirPayments.id, paymentId),
      eq(pakasirPayments.status, "pending"),
    ))
    .returning({ id: pakasirPayments.id });
  return updated.length === 1;
}

// subscriptionEvents, from_plan: lifecycle event insertion belongs in same transaction.
export type PakasirActivationResult =
  | { kind: "activated"; plan: string }
  | { kind: "addon_activated"; plan: string; entitlementId: string }
  | { kind: "idempotent"; plan: string; entitlementId?: string }
  | { kind: "ignored"; status: string }
  | { kind: "not_found" }
  | { kind: "mismatch" }
  | { kind: "owner_not_found" };

/**
 * Shared, single source of truth for completing a payment.
 *
 * Used by BOTH the live webhook (`src/app/api/webhooks/klikqris/route.ts`),
 * status polling (`src/app/api/billing/checkout-status/route.ts`), and the
 * missed-webhook recovery cron (`src/app/api/cron/pakasir-sync/route.ts`) so
 * all paths share one atomic transaction:
 *
 * - Row-locks the payment row (`SELECT ... FOR UPDATE`) before re-reading status,
 *   so concurrent webhook replay and cron recovery serialize instead of racing.
 * - Idempotent: a payment already `completed` returns `{ kind: "idempotent" }`
 *   without touching users/entitlements; the pending→completed UPDATE is
 *   conditional on `status = 'pending'` so two completions cannot double-activate.
 * - Activates plan (workspace owner), storage add-on, extra-workspace,
 *   extra-member, or AI add-on entitlement using the SAME tx helpers and
 *   idempotency keys (`providerOrderId` = payment order id, `providerEventId` =
 *   order id). Payment type / entitlement key / billing period are read from
 *   the locked DB row, never from the payload.
 *
 * Callers must verify the provider transaction first (fail-closed
 * `getKlikQrisTransactionStatus` + `status === "completed"` + amount match) —
 * this helper trusts only the DB row and the caller-supplied verified payload.
 */
export async function activateCompletedPakasirPayment(
  paymentId: string,
  input: {
    orderId: string;
    amount: number;
    paidAt: Date;
    rawPayload: Record<string, unknown>;
  },
): Promise<PakasirActivationResult> {
  const { orderId, amount, paidAt, rawPayload } = input;

  const result = await db.transaction(async (tx) => {
    const locked = await tx.execute(sql`
      SELECT id FROM pakasir_payments
      WHERE id = ${paymentId}
      FOR UPDATE
    `);
    if (locked.rowCount === 0) return { kind: "not_found" as const };

    const [current] = await tx
      .select()
      .from(pakasirPayments)
      .where(eq(pakasirPayments.id, paymentId))
      .limit(1);
    if (!current) return { kind: "not_found" as const };
    if (current.status === "completed") {
      return { kind: "idempotent" as const, plan: current.plan, entitlementId: current.entitlementRef ?? undefined };
    }
    if (current.status !== "pending") {
      return { kind: "ignored" as const, status: current.status };
    }
    if (current.orderId !== orderId || Math.round(Number(current.amount)) !== amount) {
      return { kind: "mismatch" as const };
    }

    const [workspace] = await tx
      .select({ ownerId: workspaces.ownerId })
      .from(workspaces)
      .where(eq(workspaces.id, current.workspaceId))
      .limit(1);
    if (!workspace?.ownerId) return { kind: "owner_not_found" as const };

    const expiresAt = getPeriodExpiry(paidAt, current.billingPeriod);

    // Add-on purchases (storage / extra workspace) reuse the same payment row.
    // The addon/entitlement key is persisted on the pending row, so replay/dedup
    // works exactly like plan activation: provider order_id uniqueness + the
    // pending->completed conditional update. A payment that was already handled
    // returns idempotent before any entitlement write is attempted. Add-on
    // branches intentionally never touch users.plan, so they are NOT subject to
    // the plan tier guard below — add-ons stack on top of whatever plan is
    // active.
    const storageAddonKey = current.paymentType === "storage_addon" ? current.entitlementRef : null;
    const extraWorkspace = current.paymentType === "extra_workspace";
    const extraMember = current.paymentType === "extra_member";
    const aiAddon = current.paymentType === "ai_addon";

    if (extraMember) {
      const { activateExtraMemberEntitlementTx } = await import("@/lib/extra-members");
      const qty = Number(current.entitlementRef) || 1;
      const activated = await activateExtraMemberEntitlementTx(tx, {
        userId: workspace.ownerId,
        quantity: qty,
        amount: Number(current.amount),
        billingPeriod: current.billingPeriod as "monthly" | "yearly",
        paidAt,
        providerOrderId: current.orderId,
        providerEventId: orderId,
      });
      if (activated.kind === "existing") {
        return { kind: "idempotent" as const, plan: current.plan, entitlementId: activated.entitlementId };
      }
      await tx
        .update(pakasirPayments)
        .set({
          status: "completed",
          rawPayload,
          paidAt,
          updatedAt: new Date(),
        })
        .where(eq(pakasirPayments.id, current.id));
      return { kind: "addon_activated" as const, plan: current.plan, entitlementId: activated.entitlementId };
    }

    if (aiAddon) {
      const { activateAiAddonTx } = await import("@/lib/ai-addons");
      const rawRef = current.entitlementRef ?? "ai_1000";
      const quota = rawRef === "ai_500" ? 500 : 1000;
      const activated = await activateAiAddonTx(tx, {
        userId: workspace.ownerId,
        requestsQuota: quota,
        amount: Number(current.amount),
        billingPeriod: current.billingPeriod as "monthly" | "yearly",
        paidAt,
        providerOrderId: current.orderId,
        providerEventId: orderId,
      });
      if (activated.kind === "existing") {
        return { kind: "idempotent" as const, plan: current.plan, entitlementId: activated.entitlementId };
      }
      await tx
        .update(pakasirPayments)
        .set({
          status: "completed",
          rawPayload,
          paidAt,
          updatedAt: new Date(),
        })
        .where(eq(pakasirPayments.id, current.id));
      return { kind: "addon_activated" as const, plan: current.plan, entitlementId: activated.entitlementId };
    }

    // Storage add-on: create the entitlement once (provider order/event ID
    // uniqueness guards replay), then mark the payment completed.
    if (storageAddonKey) {
      const activated = await activateStorageAddonTx(tx, {
        userId: workspace.ownerId,
        storageBytes: Number(storageAddonKey) * 1024 ** 3,
        amount: Math.round(Number(current.amount)),
        billingPeriod: current.billingPeriod,
        paidAt,
        providerOrderId: current.orderId,
        providerEventId: orderId,
      });
      if (activated.kind === "existing") {
        return { kind: "idempotent" as const, plan: current.plan, entitlementId: activated.entitlementId };
      }
      await tx
        .update(pakasirPayments)
        .set({
          status: "completed",
          rawPayload,
          paidAt,
          updatedAt: new Date(),
        })
        .where(eq(pakasirPayments.id, current.id));
      return { kind: "addon_activated" as const, plan: current.plan, entitlementId: activated.entitlementId };
    }

    // Extra-workspace add-on: create/refresh the entitlement but do not touch
    // the plan.
    if (extraWorkspace) {
      const activated = await activateExtraWorkspaceEntitlementTx(tx, {
        userId: workspace.ownerId,
        quantity: 1,
        amount: Number(current.amount),
        billingPeriod: current.billingPeriod,
        paidAt,
        providerOrderId: current.orderId,
        providerEventId: orderId,
      });
      if (activated.kind === "existing") {
        return { kind: "idempotent" as const, plan: current.plan, entitlementId: activated.entitlementId };
      }
      await tx
        .update(pakasirPayments)
        .set({
          status: "completed",
          rawPayload,
          paidAt,
          updatedAt: new Date(),
        })
        .where(eq(pakasirPayments.id, current.id));
      return { kind: "activated" as const, plan: current.plan, entitlementId: activated.entitlementId };
    }

    // Plan payment: activate the plan for the workspace owner. NEVER downgrade
    // a currently effective higher tier: a stale lower-tier payment (e.g. a
    // solo purchase created before the user later paid for team) that
    // completes late must not overwrite the active team plan. Read the user's
    // CURRENT plan + expiry inside the locked transaction and compare
    // EFFECTIVE tiers (getEffectivePlan applies the grace period), so the
    // guard sees the same state the rest of the app does.
    const [owner] = await tx
      .select({ plan: users.plan, planExpiresAt: users.planExpiresAt })
      .from(users)
      .where(eq(users.id, workspace.ownerId))
      .limit(1);

    const paidPlan = current.plan;
    const currentEffective = owner
      ? getEffectivePlan(owner.plan, owner.planExpiresAt)
      : "free";

    // Same tier = renewal (extend expiry). Higher tier = upgrade. Lower tier
    // while the current higher tier is still effective = stale payment: leave
    // the user AND the payment row untouched (still pending, so the operator
    // can see it was deliberately skipped; the payment itself was real, but
    // applying it would downgrade the user's active entitlements).
    const rank = (tier: string) => PLAN_RANK[tier] ?? 0;
    if (rank(paidPlan) < rank(currentEffective)) {
      return { kind: "ignored" as const, status: "no_downgrade" };
    }

    const lifecycleEvent = currentEffective === "free"
      ? (owner?.plan !== "free" && owner?.planExpiresAt && owner.planExpiresAt < paidAt ? "reactivated" : "started")
      : rank(paidPlan) > rank(currentEffective) ? "upgraded" : "renewed";

    await tx
      .update(users)
      .set({ plan: paidPlan, planExpiresAt: expiresAt })
      .where(eq(users.id, workspace.ownerId));

    const completed = await tx
      .update(pakasirPayments)
      .set({
        status: "completed",
        rawPayload,
        paidAt,
        updatedAt: new Date(),
      })
      .where(and(
        eq(pakasirPayments.id, current.id),
        eq(pakasirPayments.status, "pending"),
      ))
      .returning({ id: pakasirPayments.id });
    if (completed.length !== 1) return { kind: "idempotent" as const, plan: current.plan };

    await tx.insert(subscriptionEvents).values({
      userId: workspace.ownerId,
      workspaceId: current.workspaceId,
      eventType: lifecycleEvent,
      fromPlan: owner?.plan ?? "free",
      toPlan: paidPlan,
      providerOrderId: current.orderId,
      occurredAt: paidAt,
      metadata: { amount, billingPeriod: current.billingPeriod },
    }).onConflictDoNothing();

    return { kind: "activated" as const, plan: current.plan };
  });

  if (result.kind === "activated" || result.kind === "addon_activated") {
    revalidatePath("/app/billing");
  }
  return result;
}

/**
 * Missed-webhook recovery & on-demand status sync: re-fetch the provider detail
 * for a pending payment (fail-closed) and, when KlikQRIS says it is completed
 * (SUCCESS / PAID), activate it via the shared `activateCompletedPakasirPayment`
 * helper.
 *
 * Returns a summary of what happened so the cron can report per-payment outcomes.
 * Throws if the provider is unreachable or the DB write fails — the caller
 * (cron route / batch loop) catches and isolates so one bad payment never
 * blocks the rest.
 */
export async function processPakasirPayment(paymentId: string) {
  const [payment] = await db
    .select()
    .from(pakasirPayments)
    .where(eq(pakasirPayments.id, paymentId))
    .limit(1);

  if (!payment) {
    return { orderId: paymentId, outcome: "not_found" as const };
  }
  if (payment.status === "completed") {
    return { orderId: payment.orderId, outcome: "idempotent" as const };
  }
  if (payment.status !== "pending") {
    return { orderId: payment.orderId, outcome: "ignored" as const, status: payment.status };
  }

  const amount = Math.round(Number(payment.amount));
  let detail: Awaited<ReturnType<typeof getKlikQrisTransactionStatus>>;
  try {
    detail = await getKlikQrisTransactionStatus({ orderId: payment.orderId });
  } catch (err) {
    if (
      payment.createdAt.getTime() < Date.now() - STALE_PENDING_MS
      && isProviderMissingOrHtmlError(err)
      && await expireStalePendingPakasirPayment(payment.id)
    ) {
      return { orderId: payment.orderId, outcome: "expired" as const, status: "provider_missing" };
    }
    throw err;
  }

  const transaction = detail.transaction;
  if (transaction.order_id !== payment.orderId || Math.round(transaction.amount) !== amount) {
    return { orderId: payment.orderId, outcome: "ignored" as const, status: "mismatch" };
  }

  const storedSig = extractKlikQrisSignature(payment.rawPayload);
  if (storedSig && transaction.signature && !verifyKlikQrisSignature(storedSig, transaction.signature)) {
    return { orderId: payment.orderId, outcome: "ignored" as const, status: "signature_mismatch" };
  }

  const verifiedStatus = transaction?.status;

  // Fail-closed: only a provider-confirmed "completed" status may activate.
  // An explicitly expired provider status, or a provider-supplied expiry time
  // that indicates late/unpaid expiration, closes the pending row out as
  // `expired` — the row is never activated, and the terminal transition is
  // conditional on the row still being pending so a concurrent completion
  // cannot be overwritten.
  if (!verifiedStatus || verifiedStatus !== "completed") {
    if (transaction && verifiedStatus === "expired") {
      const updated = await db
        .update(pakasirPayments)
        .set({
          status: "expired",
          rawPayload: mergeRawPayload(payment.rawPayload, { statusCheck: transaction.raw }),
          updatedAt: new Date(),
        })
        .where(and(
          eq(pakasirPayments.id, payment.id),
          eq(pakasirPayments.status, "pending"),
        ))
        .returning({ id: pakasirPayments.id });
      if (updated.length === 1) {
        return { orderId: payment.orderId, outcome: "expired" as const, status: verifiedStatus };
      }
      // Row no longer pending (concurrent completion/expiry won the race) —
      // fall through to the ignored outcome rather than clobbering it.
    }
    return {
      orderId: payment.orderId,
      outcome: "ignored" as const,
      status: verifiedStatus ?? null,
    };
  }

  const parsedPaidAt = parseKlikQrisTimestamp(transaction.paid_at, transaction.created_at);
  const parsedExpiredAt = parseKlikQrisTimestamp(transaction.expired_at, transaction.created_at);

  if (
    parsedExpiredAt
    && ((parsedPaidAt && parsedPaidAt.getTime() > parsedExpiredAt.getTime())
      || (!parsedPaidAt && parsedExpiredAt.getTime() <= Date.now()))
  ) {
    const updated = await db
      .update(pakasirPayments)
      .set({
        status: "expired",
        rawPayload: mergeRawPayload(payment.rawPayload, { statusCheck: transaction.raw }),
        updatedAt: new Date(),
      })
      .where(and(
        eq(pakasirPayments.id, payment.id),
        eq(pakasirPayments.status, "pending"),
      ))
      .returning({ id: pakasirPayments.id });
    if (updated.length === 1) {
      return { orderId: payment.orderId, outcome: "expired" as const, status: verifiedStatus };
    }
  }

  const paidAt = parsedPaidAt ?? new Date();
  if (Number.isNaN(paidAt.getTime())) {
    return { orderId: payment.orderId, outcome: "ignored" as const, status: verifiedStatus };
  }

  const result = await activateCompletedPakasirPayment(payment.id, {
    orderId: payment.orderId,
    amount,
    paidAt,
    rawPayload: mergeRawPayload(payment.rawPayload, { statusCheck: transaction.raw }),
  });

  return {
    orderId: payment.orderId,
    outcome: result.kind,
    plan: result.kind === "activated" || result.kind === "addon_activated" ? result.plan : undefined,
  };
}

export const syncSinglePaymentStatus = processPakasirPayment;

export type PakasirSyncReport = {
  scanned: number;
  activated: number;
  idempotent: number;
  ignored: number;
  expired: number;
  errored: number;
  processed: Array<{
    orderId: string;
    outcome: string;
    status?: string | null;
    plan?: string;
    error?: string;
  }>;
};

/**
 * Scan pending payments (bounded by `limit`, oldest first) and attempt to
 * complete each one via the provider. A provider/DB failure on one payment is
 * caught and recorded so the rest of the batch still runs.
 */
export async function syncPendingPakasirPayments(limit = 25): Promise<PakasirSyncReport> {
  const pending = await db
    .select()
    .from(pakasirPayments)
    .where(eq(pakasirPayments.status, "pending"))
    .orderBy(pakasirPayments.createdAt)
    .limit(limit);

  const processed: PakasirSyncReport["processed"] = [];
  for (const payment of pending) {
    try {
      const result = await processPakasirPayment(payment.id);
      processed.push(result);
    } catch (err) {
      // Isolate: one failed payment must not block the rest of the batch.
      processed.push({
        orderId: payment.orderId,
        outcome: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const summarize = (outcome: string) => processed.filter((r) => r.outcome === outcome).length;
  return {
    scanned: pending.length,
    activated: summarize("activated") + summarize("addon_activated"),
    idempotent: summarize("idempotent"),
    ignored: summarize("ignored"),
    expired: summarize("expired"),
    errored: summarize("error"),
    processed,
  };
}
