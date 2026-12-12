import { NextResponse } from "next/server";
import { enforceRateLimitResponse } from "@/lib/distributed-rate-limit";

export async function POST(request: Request) {
  const limited = await enforceRateLimitResponse(request, "webhook:pakasir", { limit: 120, windowSec: 60 });
  if (limited) return limited;

  return NextResponse.json(
    { error: "Pakasir has been replaced by KlikQRIS. Use /api/webhooks/klikqris." },
    { status: 410 },
  );
}

export async function GET() {
  return NextResponse.json({
    ok: false,
    deprecated: true,
    provider: "klikqris",
    replacement: "/api/webhooks/klikqris",
  });
}
