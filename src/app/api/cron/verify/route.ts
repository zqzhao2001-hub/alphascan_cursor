import { NextRequest, NextResponse } from "next/server";
import { verifyDueCheckpoints } from "@/lib/checkpoints";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

/**
 * Lightweight checkpoint verifier. Run every 5-10 min via cron so short-horizon
 * (30m/5m…) predictions get scored promptly:
 *   GET /api/cron/verify?key=SECRET
 * Protected by CRON_SECRET when set.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const key = req.nextUrl.searchParams.get("key");
    const auth = req.headers.get("authorization");
    if (key !== secret && auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }
  const limit = parseInt(req.nextUrl.searchParams.get("limit") || "40", 10);
  try {
    const processed = await verifyDueCheckpoints(limit);
    return NextResponse.json({ ok: true, processed });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
