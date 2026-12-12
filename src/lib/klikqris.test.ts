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

  it("calls POST /qrisv2/create with required auth headers and parses amounts", async () => {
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
    expect(url).toBe("https://klikqris.com/api/qrisv2/create");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("test-api-key");
    expect((init.headers as Record<string, string>).id_merchant).toBe("178031478840");
    expect(result.amount).toBe(99000);
    expect(result.amount_uniq).toBe(21);
    expect(result.total_amount).toBe(99021);
    expect(result.signature).toBe("sig-xyz");
    expect(result.direct_url).toBe("https://klikqris.com/payqris/178031478840/CUB-123");
  });

  it("calls GET /qrisv2/status/{merchantId}/{orderId} and normalizes status", async () => {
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
    expect(url).toBe("https://klikqris.com/api/qrisv2/status/178031478840/CUB-123");
    expect(init.method).toBe("GET");
    expect(transaction.status).toBe("completed");
    expect(transaction.amount).toBe(99000);
    expect(transaction.total_amount).toBe(99021);
  });
});
