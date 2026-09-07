import { NextResponse } from "next/server";
import { getHotTokens } from "@/lib/hotness";

export async function GET() {
  try {
    const tokens = await getHotTokens(10);
    return NextResponse.json({ tokens });
  } catch {
    return NextResponse.json({ tokens: [] });
  }
}
