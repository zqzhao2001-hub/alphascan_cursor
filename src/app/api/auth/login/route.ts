import { NextRequest, NextResponse } from "next/server";
import { isValidEmail, passwordError } from "@/lib/auth/crypto";
import { loginUser, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body.email || "");
    const password = String(body.password || "");

    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "邮箱格式不正确" }, { status: 400 });
    }
    const pwErr = passwordError(password);
    if (pwErr) return NextResponse.json({ error: pwErr }, { status: 400 });

    const result = await loginUser(email, password);
    if (!result.ok) {
      const status = result.code === "unverified" ? 403 : 401;
      return NextResponse.json({ error: result.error, code: result.code }, { status });
    }

    const res = NextResponse.json({ ok: true, user: result.user });
    res.cookies.set(SESSION_COOKIE, result.sessionToken, sessionCookieOptions(result.expiresAt));
    return res;
  } catch (e) {
    console.error("[auth/login]", e);
    return NextResponse.json({ error: "登录失败" }, { status: 500 });
  }
}
