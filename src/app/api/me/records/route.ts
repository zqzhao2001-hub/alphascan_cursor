import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listUserQueries } from "@/lib/token-catalog";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const records = await listUserQueries(user.id, 100);
  return NextResponse.json({
    records: records.map((r) => ({
      id: r.id,
      symbol: r.symbol,
      name: r.name || "",
      chain: r.chain,
      address: r.address || "",
      venue: r.venue,
      analyzedAt: r.queriedAt,
      overallScore: r.overallScore ?? 0,
      overallVerdict: r.overallVerdict || "yellow",
      priceAtAnalysis: r.priceAtQuery,
    })),
  });
}
