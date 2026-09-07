import { NextRequest, NextResponse } from "next/server";
import { isValidEmail, passwordError } from "@/lib/auth/crypto";
import { registerUser } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body.email || "");
    const password = String(body.password || "");
    const passwordConfirm = body.passwordConfirm != null ? String(body.passwordConfirm) : null;

    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "邮箱格式不正确" }, { status: 400 });
    }
    const pwErr = passwordError(password);
    if (pwErr) return NextResponse.json({ error: pwErr }, { status: 400 });
    if (passwordConfirm !== null && password !== passwordConfirm) {
      return NextResponse.json({ error: "两次输入的密码不一致" }, { status: 400 });
    }

    const result = await registerUser(email, password);
    if (!result.ok) {
      return NextResponse.json({ error: result.error, code: result.code }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      user: result.user,
      message: "注册成功，请查收验证邮件",
    });
  } catch (e) {
    console.error("[auth/register]", e);
    return NextResponse.json({ error: "注册失败" }, { status: 500 });
  }
}
