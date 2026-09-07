import { NextRequest, NextResponse } from "next/server";
import { isValidEmail, passwordError } from "@/lib/auth/crypto";
import { confirmPasswordReset } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body.email || "");
    const code = String(body.code || "");
    const newPassword = String(body.newPassword || "");
    const newPasswordConfirm = body.newPasswordConfirm != null ? String(body.newPasswordConfirm) : null;

    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "邮箱格式不正确" }, { status: 400 });
    }
    const pwErr = passwordError(newPassword);
    if (pwErr) return NextResponse.json({ error: pwErr }, { status: 400 });
    if (newPasswordConfirm !== null && newPassword !== newPasswordConfirm) {
      return NextResponse.json({ error: "两次输入的新密码不一致" }, { status: 400 });
    }

    const result = await confirmPasswordReset(email, code, newPassword);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ ok: true, message: "密码已重置，请登录" });
  } catch (e) {
    console.error("[auth/reset-password]", e);
    return NextResponse.json({ error: "重置失败" }, { status: 500 });
  }
}
