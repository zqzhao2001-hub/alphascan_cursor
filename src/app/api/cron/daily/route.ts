import { NextRequest, NextResponse } from "next/server";
import { runDailyJob } from "@/lib/daily-job";

// Long-running job; give it room. (Vercel: configure maxDuration in project settings.)
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Cron-triggered daily job. Protect with CRON_SECRET:
 *   GET /api/cron/daily?key=SECRET
 * or header `Authorization: Bearer SECRET` (Vercel Cron style).
 * If CRON_SECRET is unset, the endpoint is open (fine for local/manual use).
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const key = req.nextUrl.searchParams.get("key");
    const auth = req.headers.get("authorization");
    const ok = key === secret || auth === `Bearer ${secret}`;
    if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const trendingLimit = parseInt(req.nextUrl.searchParams.get("trending") || "15", 10);
  const newLimit = parseInt(req.nextUrl.searchParams.get("new") || "30", 10);

  try {
    const logs: string[] = [];
    const result = await runDailyJob({
      trendingLimit,
      newLimit,
      onLog: (m) => logs.push(m),
    });
    return NextResponse.json({ ok: true, result, logs });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
