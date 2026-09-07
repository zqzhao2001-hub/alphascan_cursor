import { NextRequest, NextResponse } from "next/server";
import { isValidEmail } from "@/lib/auth/crypto";
import { resendVerification } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body.email || "");
    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "邮箱格式不正确" }, { status: 400 });
    }
    const result = await resendVerification(email);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, message: "验证邮件已重新发送" });
  } catch (e) {
    console.error("[auth/resend]", e);
    return NextResponse.json({ error: "发送失败" }, { status: 500 });
  }
}
