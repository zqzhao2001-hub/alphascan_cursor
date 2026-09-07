import { NextResponse } from "next/server";
import { getDanmu, maybeRefreshDanmu } from "@/lib/danmu";

export async function GET() {
  try {
    // Lazy hourly refresh (fire-and-forget so the response stays fast)
    maybeRefreshDanmu().catch(() => {});
    const danmu = await getDanmu();
    return NextResponse.json({ danmu });
  } catch {
    return NextResponse.json({ danmu: [] });
  }
}
