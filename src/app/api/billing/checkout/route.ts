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
import { canPurchaseStorageAddon } from "@/lib/storage-addons";
import { getWorkspaceForCurrentUser } from "@/lib/workspace";
import {
  getPlanAmount,
  getStorageAddonAmount,
  isBillingPlan,
  isStorageAddonKey,
  type BillingPeriod,
  type BillingPlan,
  type StorageAddonKey,
} from "@/lib/billing-plans";

const PLAN_RANK: Record<BillingPlan, number> = {
  free: 0,
  solo: 1,
  team: 2,
};

function rank(plan: BillingPlan) {
  return PLAN_RANK[plan] ?? 0;
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Browser-only endpoint: reject cross-origin POSTs (CSRF). Origin is
  // compared against NEXT_PUBLIC_APP_URL (or Host as fallback), so a
  // drive-by form on an attacker site cannot start a KlikQRIS checkout.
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

  const body = await request.json().catch(() => ({}));
  const period = String(body.period || "yearly").toLowerCase() as BillingPeriod;
  if (period !== "monthly" && period !== "yearly") {
    return NextResponse.json({ error: "Periode billing tidak valid." }, { status: 400 });
  }

  const addonRaw = body.addon ?? null;
  if (addonRaw !== null) {
    if (!isStorageAddonKey(addonRaw)) {
      return NextResponse.json({ error: "Ukuran add-on tidak valid. Pilih 5, 10, atau 15 GB." }, { status: 400 });
    }
    const addon = addonRaw as StorageAddonKey;

    const activeWsId = await getWorkspaceForCurrentUser();
    const [membership] = await db
      .select({ workspaceId: workspaceMembers.workspaceId, role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.userId, session.user.id),
          eq(workspaceMembers.workspaceId, activeWsId),
        ),
      )
      .limit(1);

    if (!membership?.workspaceId) {
      return NextResponse.json({ error: "Workspace tidak ditemukan" }, { status: 404 });
    }
    if (membership.role !== "owner") {
      return NextResponse.json({ error: "Hanya pemilik workspace yang dapat melakukan pembayaran." }, { status: 403 });
    }

    const purchaseCheck = await canPurchaseStorageAddon(session.user.id);
    if (!purchaseCheck.allowed) {
      return NextResponse.json({ error: purchaseCheck.reason }, { status: 409 });
    }

    const [planOwner] = await db
      .select({ plan: users.plan })
      .from(users)
      .where(eq(users.id, session.user.id))
      .limit(1);
    const addonPlan = (planOwner?.plan ?? "free") as BillingPlan;
    if (addonPlan === "free") {
      return NextResponse.json({ error: "Storage add-on hanya tersedia untuk plan berbayar." }, { status: 409 });
    }

    const amount = getStorageAddonAmount(addon, period);
    const shortWs = membership.workspaceId.replace(/-/g, "").slice(0, 10).toUpperCase();
    const orderId = `CUB-${shortWs}-GB${addon}-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`;
    const keterangan = `Koobikel Storage +${addon}GB (${period})`;

    try {
      const payment = await createKlikQrisTransaction({ orderId, amount, keterangan });

      await db.insert(pakasirPayments).values({
        workspaceId: membership.workspaceId,
        orderId,
        plan: addonPlan,
        billingPeriod: period,
        paymentType: "storage_addon",
        entitlementRef: String(addon),
        amount: String(amount),
        status: "pending",
        paymentMethod: "KLIKQRIS",
        rawPayload: payment,
      });

      return NextResponse.json({
        success: true,
        data: {
          orderId,
          addon: Number(addon),
          amount,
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

  const plan = String(body.plan || "").toLowerCase();
  if (!isBillingPlan(plan)) {
    return NextResponse.json({ error: "Plan tidak valid. Pilih solo atau team." }, { status: 400 });
  }
  if (plan === "free") {
    return NextResponse.json({ error: "Plan free tidak butuh pembayaran." }, { status: 400 });
  }

  const [user] = await db
    .select({ plan: users.plan, planExpiresAt: users.planExpiresAt })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  if (!user) {
    return NextResponse.json({ error: "User tidak ditemukan" }, { status: 404 });
  }

  const effectivePlan = getEffectivePlan(user.plan, user.planExpiresAt);
  const now = new Date();

  if (rank(plan) < rank(effectivePlan)) {
    if (effectivePlan !== "free" && user.planExpiresAt && user.planExpiresAt > now) {
      return NextResponse.json(
        { error: "Downgrade belum tersedia. Plan aktif masih berjalan." },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { error: "Hanya upgrade ke plan lebih tinggi yang diizinkan." },
      { status: 409 },
    );
  }

  const activeWsId = await getWorkspaceForCurrentUser();
  const [membership] = await db
    .select({ workspaceId: workspaceMembers.workspaceId, role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.userId, session.user.id),
        eq(workspaceMembers.workspaceId, activeWsId),
      ),
    )
    .limit(1);

  if (!membership?.workspaceId) {
    return NextResponse.json({ error: "Workspace tidak ditemukan" }, { status: 404 });
  }
  if (membership.role !== "owner") {
    return NextResponse.json({ error: "Hanya pemilik workspace yang dapat melakukan pembayaran." }, { status: 403 });
  }

  const amount = getPlanAmount(plan as Exclude<BillingPlan, "free">, period);
  const shortWs = membership.workspaceId.replace(/-/g, "").slice(0, 10).toUpperCase();
  const orderId = `CUB-${shortWs}-${plan.toUpperCase()}-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`;
  const keterangan = `Koobikel Plan ${plan.toUpperCase()} (${period})`;

  try {
    const payment = await createKlikQrisTransaction({ orderId, amount, keterangan });

    await db.insert(pakasirPayments).values({
      workspaceId: membership.workspaceId,
      orderId,
      plan,
      billingPeriod: period,
      paymentType: "plan",
      amount: String(amount),
      status: "pending",
      paymentMethod: "KLIKQRIS",
      rawPayload: payment,
    });

    return NextResponse.json({
      success: true,
      data: {
        orderId,
        plan,
        amount,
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
