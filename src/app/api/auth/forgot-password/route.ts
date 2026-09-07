import { NextRequest, NextResponse } from "next/server";
import { isValidEmail } from "@/lib/auth/crypto";
import { requestPasswordReset } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body.email || "");
    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "邮箱格式不正确" }, { status: 400 });
    }
    await requestPasswordReset(email);
    return NextResponse.json({ ok: true, message: "若该邮箱已注册，验证码已发送" });
  } catch (e) {
    console.error("[auth/forgot-password]", e);
    return NextResponse.json({ error: "发送失败" }, { status: 500 });
  }
}
