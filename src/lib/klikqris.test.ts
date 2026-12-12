import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createKlikQrisTransaction,
  extractKlikQrisSignature,
  getKlikQrisTransactionStatus,
  isKlikQrisConfigured,
  normalizeKlikQrisStatus,
  parseKlikQrisTimestamp,
  verifyKlikQrisSignature,
} from "@/lib/klikqris";

describe("KlikQRIS client helpers", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.KLIKQRIS_API_KEY = "test-api-key";
    process.env.KLIKQRIS_MERCHANT_ID = "178031478840";
    delete process.env.KLIKQRIS_API_URL;
    delete process.env.KLIKQRIS_MODE;
    delete process.env.KLIKQRIS_CALLBACK_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("checks configuration presence", () => {
    expect(isKlikQrisConfigured()).toBe(true);
    delete process.env.KLIKQRIS_API_KEY;
    expect(isKlikQrisConfigured()).toBe(false);
  });

  it("normalizes KlikQRIS statuses consistently", () => {
    expect(normalizeKlikQrisStatus("SUCCESS")).toBe("completed");
    expect(normalizeKlikQrisStatus("paid")).toBe("completed");
    expect(normalizeKlikQrisStatus("COMPLETED")).toBe("completed");
    expect(normalizeKlikQrisStatus("PENDING")).toBe("pending");
    expect(normalizeKlikQrisStatus("EXPIRED")).toBe("expired");
    expect(normalizeKlikQrisStatus("CANCELED")).toBe("expired");
    expect(normalizeKlikQrisStatus("UNKNOWN")).toBeNull();
  });

  it("parses naive timestamps as WIB (+07:00) by default and honors explicit offsets", () => {
    const naive = parseKlikQrisTimestamp("2026-07-28 06:57:10");
    expect(naive?.toISOString()).toBe("2026-07-27T23:57:10.000Z");

    const explicit = parseKlikQrisTimestamp("2026-07-28T06:57:10Z");
    expect(explicit?.toISOString()).toBe("2026-07-28T06:57:10.000Z");

    const invalid = parseKlikQrisTimestamp("not-a-date");
    expect(invalid).toBeNull();
  });

  it("validates signatures in constant time and extracts from stored payloads", () => {
    expect(verifyKlikQrisSignature("abc123", "abc123")).toBe(true);
    expect(verifyKlikQrisSignature("abc123", "abc124")).toBe(false);
    expect(verifyKlikQrisSignature("abc123", null)).toBe(false);
    expect(extractKlikQrisSignature({ signature: "sig-top" })).toBe("sig-top");
    expect(extractKlikQrisSignature({ raw: { signature: "sig-nested" } })).toBe("sig-nested");
    expect(extractKlikQrisSignature(null)).toBeNull();
  });

  it("calls POST /qris/create in PG KlikQRIS mode with auth headers and callback_url", async () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://app.koobikel.com/";
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          status: true,
          message: "Transaction Created Successfully",
          data: {
            order_id: "CUB-123",
            amount: "99000.00",
            amount_uniq: "21.00",
            total_amount: "99021.00",
            status: "PENDING",
            qris_url: "https://klikqris.com/storage/qris_api/qris_CUB-123.png",
            qris_image: "data:image/png;base64,AAA",
            expired_at: "2026-12-12 12:30:00",
            created_at: "2026-12-12 11:30:00",
            signature: "sig-xyz",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock;

    const result = await createKlikQrisTransaction({
      orderId: "CUB-123",
      amount: 99000,
      keterangan: "Plan Solo",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://klikqris.com/api/qris/create");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("test-api-key");
    expect((init.headers as Record<string, string>).id_merchant).toBe("178031478840");
    expect(JSON.parse(String(init.body))).toMatchObject({
      order_id: "CUB-123",
      id_merchant: "178031478840",
      amount: 99000,
      callback_url: "https://app.koobikel.com/api/webhooks/klikqris",
    });
    expect(result.amount).toBe(99000);
    expect(result.amount_uniq).toBe(21);
    expect(result.total_amount).toBe(99021);
    expect(result.signature).toBe("sig-xyz");
    expect(result.direct_url).toBe("https://klikqris.com/payqris/178031478840/CUB-123");
  });

  it("calls GET /qris/status/{orderId} in PG KlikQRIS mode and normalizes status", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          status: true,
          message: "Transaction detail retrieved",
          data: {
            order_id: "CUB-123",
            amount: "99000.00",
            amount_uniq: "21.00",
            total_amount: "99021.00",
            status: "SUCCESS",
            paid_at: "2026-12-12 11:35:00",
            expired_at: "2026-12-12 12:30:00",
            created_at: "2026-12-12 11:30:00",
            signature: "sig-xyz",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock;

    const { transaction } = await getKlikQrisTransactionStatus({ orderId: "CUB-123" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://klikqris.com/api/qris/status/CUB-123");
    expect(init.method).toBe("GET");
    expect(transaction.status).toBe("completed");
    expect(transaction.amount).toBe(99000);
    expect(transaction.total_amount).toBe(99021);
  });

  it("routes to /qrisv2/* when KLIKQRIS_MODE=mypg is set", async () => {
    process.env.KLIKQRIS_MODE = "mypg";
    const fetchMock = vi.fn<typeof fetch>(async (url) =>
      new Response(
        JSON.stringify({
          status: true,
          message: "ok",
          data: {
            order_id: "CUB-123",
            amount: "50000.00",
            amount_uniq: "0",
            total_amount: "50000.00",
            status: String(url).includes("/status/") ? "PENDING" : "PENDING",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock;

    await createKlikQrisTransaction({ orderId: "CUB-123", amount: 50000 });
    await getKlikQrisTransactionStatus({ orderId: "CUB-123" });

    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("https://klikqris.com/api/qrisv2/create");
    expect((fetchMock.mock.calls[1] as unknown as [string])[0]).toBe(
      "https://klikqris.com/api/qrisv2/status/178031478840/CUB-123",
    );
  });
});
