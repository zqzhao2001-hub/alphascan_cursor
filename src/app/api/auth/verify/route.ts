import { NextRequest, NextResponse } from "next/server";
import { verifyEmailToken } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") || "";
  const appUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3002").replace(
    /\/$/,
    ""
  );

  if (!token) {
    return NextResponse.redirect(`${appUrl}/login?error=missing_token`);
  }

  const result = await verifyEmailToken(token);
  if (!result.ok) {
    return NextResponse.redirect(`${appUrl}/login?error=${encodeURIComponent(result.error || "verify_failed")}`);
  }

  return NextResponse.redirect(`${appUrl}/login?verified=1`);
}
