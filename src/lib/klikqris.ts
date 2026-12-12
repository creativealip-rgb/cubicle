import { timingSafeEqual } from "node:crypto";

const DEFAULT_KLIKQRIS_API_URL = "https://klikqris.com/api";
const USER_AGENT = "Koobikel/1.0 (+https://koobikel.com)";

export type KlikQrisNormalizedStatus = "pending" | "completed" | "expired";

export type KlikQrisPayment = {
  order_id: string;
  merchant_id: string;
  amount: number;
  amount_uniq: number;
  total_amount: number;
  status: string;
  qris_url: string | null;
  qris_image: string | null;
  direct_url: string;
  expired_at: string | null;
  expired_at_iso: string | null;
  signature: string | null;
  keterangan: string | null;
  raw: Record<string, unknown>;
};

export type KlikQrisStatusDetail = {
  order_id: string;
  amount: number;
  amount_uniq: number;
  total_amount: number;
  status: KlikQrisNormalizedStatus | null;
  raw_status: string | null;
  paid_at: string | null;
  expired_at: string | null;
  created_at: string | null;
  signature: string | null;
  raw: Record<string, unknown>;
};

export type KlikQrisMode = "pg" | "mypg";

function config() {
  const apiKey = process.env.KLIKQRIS_API_KEY?.trim();
  const merchantId = process.env.KLIKQRIS_MERCHANT_ID?.trim();
  const baseUrl = (process.env.KLIKQRIS_API_URL?.trim() || DEFAULT_KLIKQRIS_API_URL).replace(/\/+$/, "");
  const rawMode = process.env.KLIKQRIS_MODE?.trim().toLowerCase();
  const mode: KlikQrisMode = rawMode === "mypg" || rawMode === "my_pg" || rawMode === "v2" ? "mypg" : "pg";
  const explicitCallback = process.env.KLIKQRIS_CALLBACK_URL?.trim();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const callbackUrl = explicitCallback || (appUrl ? `${appUrl.replace(/\/+$/, "")}/api/webhooks/klikqris` : null);
  if (!apiKey || !merchantId) return null;
  return { apiKey, merchantId, baseUrl, mode, callbackUrl };
}

export function isKlikQrisConfigured(): boolean {
  return Boolean(config());
}

export function klikQrisMerchantId(): string | null {
  return config()?.merchantId ?? null;
}

export function normalizeKlikQrisStatus(raw: unknown): KlikQrisNormalizedStatus | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "SUCCESS" || upper === "PAID" || upper === "COMPLETED") {
    return "completed";
  }
  if (upper === "EXPIRED" || upper === "CANCELED" || upper === "CANCELLED" || upper === "FAILED") {
    return "expired";
  }
  if (upper === "PENDING") {
    return "pending";
  }
  return null;
}

function toIsoBase(naive: string): string {
  return naive.trim().replace(" ", "T");
}

function hasExplicitTimezone(value: string): boolean {
  return /(Z|[+-]\d{2}:?\d{2})$/i.test(value.trim());
}

export function parseKlikQrisTimestamp(
  value: string | null | undefined,
  referenceCreatedAt?: string | null,
): Date | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (hasExplicitTimezone(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  let tzSuffix = "+07:00";
  if (typeof referenceCreatedAt === "string" && referenceCreatedAt.trim() && !hasExplicitTimezone(referenceCreatedAt)) {
    const refBase = toIsoBase(referenceCreatedAt);
    const refWib = new Date(`${refBase}+07:00`);
    const refUtc = new Date(`${refBase}Z`);
    if (!Number.isNaN(refWib.getTime()) && !Number.isNaN(refUtc.getTime())) {
      const now = Date.now();
      tzSuffix = Math.abs(refWib.getTime() - now) <= Math.abs(refUtc.getTime() - now) ? "+07:00" : "Z";
    }
  }

  const parsed = new Date(`${toIsoBase(trimmed)}${tzSuffix}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(num) ? num : fallback;
}

function toOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function createKlikQrisTransaction(params: {
  orderId: string;
  amount: number;
  keterangan?: string;
}): Promise<KlikQrisPayment> {
  const cfg = config();
  if (!cfg) {
    throw new Error("KLIKQRIS_API_KEY/KLIKQRIS_MERCHANT_ID not configured");
  }

  const roundedAmount = Math.round(params.amount);
  const keterangan = params.keterangan?.trim() || `Pembayaran Koobikel ${params.orderId}`;

  const createPath = cfg.mode === "mypg" ? "/qrisv2/create" : "/qris/create";
  const requestBody: Record<string, unknown> = {
    order_id: params.orderId,
    id_merchant: cfg.merchantId,
    amount: roundedAmount,
    keterangan,
  };
  if (cfg.callbackUrl) {
    requestBody.callback_url = cfg.callbackUrl;
  }

  const response = await fetch(`${cfg.baseUrl}${createPath}`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": USER_AGENT,
      "x-api-key": cfg.apiKey,
      id_merchant: cfg.merchantId,
    },
    body: JSON.stringify(requestBody),
    cache: "no-store",
  });

  const text = await response.text();
  let json: { status?: unknown; message?: unknown; data?: unknown } | null = null;
  try {
    json = text ? (JSON.parse(text) as { status?: unknown; message?: unknown; data?: unknown }) : null;
  } catch {
    json = null;
  }

  if (!response.ok || json?.status !== true || !json.data || typeof json.data !== "object") {
    const msg = typeof json?.message === "string" ? json.message : text.slice(0, 200);
    throw new Error(`KlikQRIS HTTP ${response.status}: ${msg}`);
  }

  const data = json.data as Record<string, unknown>;
  const createdAtStr = toOptionalString(data.created_at);
  const expiredAtStr = toOptionalString(data.expired_at);
  let expiredDate = parseKlikQrisTimestamp(expiredAtStr, createdAtStr);
  if (!expiredDate) {
    const minutes = toFiniteNumber(data.expired_menit, 0);
    if (minutes > 0) {
      expiredDate = new Date(Date.now() + minutes * 60 * 1000);
    }
  }

  const orderId = toOptionalString(data.order_id) ?? params.orderId;
  const directUrl =
    toOptionalString(data.direct_url) ??
    `https://klikqris.com/payqris/${encodeURIComponent(cfg.merchantId)}/${encodeURIComponent(orderId)}`;

  return {
    order_id: orderId,
    merchant_id: cfg.merchantId,
    amount: toFiniteNumber(data.amount, roundedAmount),
    amount_uniq: toFiniteNumber(data.amount_uniq, 0),
    total_amount: toFiniteNumber(data.total_amount, roundedAmount),
    status: toOptionalString(data.status) ?? "PENDING",
    qris_url: toOptionalString(data.qris_url),
    qris_image: toOptionalString(data.qris_image),
    direct_url: directUrl,
    expired_at: expiredAtStr,
    expired_at_iso: expiredDate ? expiredDate.toISOString() : null,
    signature: toOptionalString(data.signature),
    keterangan: toOptionalString(data.keterangan) ?? keterangan,
    raw: data,
  };
}

export async function getKlikQrisTransactionStatus(params: {
  orderId: string;
}): Promise<{ transaction: KlikQrisStatusDetail }> {
  const cfg = config();
  if (!cfg) {
    throw new Error("KLIKQRIS_API_KEY/KLIKQRIS_MERCHANT_ID not configured");
  }

  const statusPath =
    cfg.mode === "mypg"
      ? `/qrisv2/status/${encodeURIComponent(cfg.merchantId)}/${encodeURIComponent(params.orderId)}`
      : `/qris/status/${encodeURIComponent(params.orderId)}`;

  const response = await fetch(
    `${cfg.baseUrl}${statusPath}`,
    {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": USER_AGENT,
        "x-api-key": cfg.apiKey,
        id_merchant: cfg.merchantId,
      },
      cache: "no-store",
    },
  );

  const text = await response.text();
  let json: { status?: unknown; message?: unknown; data?: unknown } | null = null;
  try {
    json = text ? (JSON.parse(text) as { status?: unknown; message?: unknown; data?: unknown }) : null;
  } catch {
    json = null;
  }

  if (!response.ok || json?.status !== true || !json.data || typeof json.data !== "object") {
    const msg = typeof json?.message === "string" ? json.message : text.slice(0, 200);
    throw new Error(`KlikQRIS status HTTP ${response.status}: ${msg}`);
  }

  const data = json.data as Record<string, unknown>;
  const rawStatus = toOptionalString(data.status);

  return {
    transaction: {
      order_id: toOptionalString(data.order_id) ?? params.orderId,
      amount: toFiniteNumber(data.amount, 0),
      amount_uniq: toFiniteNumber(data.amount_uniq, 0),
      total_amount: toFiniteNumber(data.total_amount, 0),
      status: normalizeKlikQrisStatus(rawStatus),
      raw_status: rawStatus,
      paid_at: toOptionalString(data.paid_at) ?? toOptionalString(data.payment_date),
      expired_at: toOptionalString(data.expired_at),
      created_at: toOptionalString(data.created_at),
      signature: toOptionalString(data.signature),
      raw: data,
    },
  };
}

export function extractKlikQrisSignature(rawPayload: unknown): string | null {
  if (!rawPayload || typeof rawPayload !== "object") return null;
  const record = rawPayload as Record<string, unknown>;
  if (typeof record.signature === "string" && record.signature.trim()) {
    return record.signature.trim();
  }
  if (record.raw && typeof record.raw === "object") {
    const nested = (record.raw as Record<string, unknown>).signature;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return null;
}

export function verifyKlikQrisSignature(expected: string | null, received: string | null): boolean {
  if (!expected || !received) return false;
  const expectedBuf = Buffer.from(expected.trim(), "utf8");
  const receivedBuf = Buffer.from(received.trim(), "utf8");
  if (expectedBuf.length === 0 || expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, receivedBuf);
}
