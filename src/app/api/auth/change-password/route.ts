import { NextRequest, NextResponse } from "next/server";
import { changePassword, getCurrentUser } from "@/lib/auth";
import { passwordError } from "@/lib/auth/crypto";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  try {
    const body = await req.json();
    const currentPassword = String(body.currentPassword || "");
    const newPassword = String(body.newPassword || "");
    const newPasswordConfirm = body.newPasswordConfirm != null ? String(body.newPasswordConfirm) : null;

    const pwErr = passwordError(newPassword);
    if (pwErr) return NextResponse.json({ error: pwErr }, { status: 400 });
    if (newPasswordConfirm !== null && newPassword !== newPasswordConfirm) {
      return NextResponse.json({ error: "两次输入的新密码不一致" }, { status: 400 });
    }

    const result = await changePassword(user.id, currentPassword, newPassword);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[auth/change-password]", e);
    return NextResponse.json({ error: "修改失败" }, { status: 500 });
  }
}
