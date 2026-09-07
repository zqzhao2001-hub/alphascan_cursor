"use client";

import { FormEvent, useEffect, useState } from "react";

type User = { id: string; email: string; emailVerified: boolean };

export default function AccountPage() {
  const [user, setUser] = useState<User | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPassword2, setNewPassword2] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const [resetOpen, setResetOpen] = useState(false);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [resetPassword, setResetPassword] = useState("");
  const [resetPassword2, setResetPassword2] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetInfo, setResetInfo] = useState("");

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => {
        if (!d.user) {
          window.location.href = "/login";
          return;
        }
        setUser(d.user);
      })
      .catch(() => {
        window.location.href = "/login";
      });
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    if (newPassword !== newPassword2) {
      setError("两次输入的新密码不一致");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          newPasswordConfirm: newPassword2,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "修改失败");
        return;
      }
      setInfo("密码已更新");
      setCurrentPassword("");
      setNewPassword("");
      setNewPassword2("");
    } catch {
      setError("网络错误");
    } finally {
      setLoading(false);
    }
  }

  async function sendResetCode() {
    if (!user) return;
    setResetLoading(true);
    setResetError("");
    setResetInfo("");
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: user.email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResetError(data.error || "发送失败");
        return;
      }
      setCodeSent(true);
      setResetInfo("验证码已发送到你的邮箱");
    } catch {
      setResetError("网络错误");
    } finally {
      setResetLoading(false);
    }
  }

  async function onResetSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setResetError("");
    setResetInfo("");
    if (resetPassword !== resetPassword2) {
      setResetError("两次输入的新密码不一致");
      return;
    }
    setResetLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: user.email,
          code,
          newPassword: resetPassword,
          newPasswordConfirm: resetPassword2,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResetError(data.error || "重置失败");
        return;
      }
      setResetInfo("密码已通过邮箱验证码重置");
      setCode("");
      setResetPassword("");
      setResetPassword2("");
      setCodeSent(false);
      setResetOpen(false);
      setInfo("密码已重置成功");
    } catch {
      setResetError("网络错误");
    } finally {
      setResetLoading(false);
    }
  }

  if (!user) {
    return <div className="max-w-md mx-auto px-5 py-12 text-center text-sm text-ink/50">加载中…</div>;
  }

  return (
    <div className="max-w-md mx-auto px-5 py-12">
      <h1 className="font-display text-3xl font-semibold mb-2">账号设置</h1>
      <p className="text-sm text-ink/60 mb-8">邮箱：{user.email}</p>

      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-sm font-medium">当前密码</label>
            <button
              type="button"
              className="text-xs text-ink/60 underline hover:text-ink"
              onClick={() => {
                setResetOpen((v) => !v);
                setResetError("");
                setResetInfo("");
              }}
            >
              忘记当前密码？
            </button>
          </div>
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)]"
            autoComplete="current-password"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1.5">新密码</label>
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)]"
            placeholder="至少 8 位"
            autoComplete="new-password"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1.5">确认新密码</label>
          <input
            type="password"
            required
            minLength={8}
            value={newPassword2}
            onChange={(e) => setNewPassword2(e.target.value)}
            className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)]"
            autoComplete="new-password"
          />
        </div>

        {error && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2">{error}</p>}
        {info && <p className="text-sm text-ink/80 bg-lime/40 border border-ink/20 rounded-xl px-4 py-2">{info}</p>}

        <button
          type="submit"
          disabled={loading}
          className="w-full bg-ink text-lime font-semibold rounded-full px-4 py-3 text-sm hover:-translate-y-0.5 transition-transform disabled:opacity-40 border-2 border-ink"
        >
          {loading ? "保存中…" : "更新密码"}
        </button>
      </form>

      {resetOpen && (
        <div className="mt-10 pt-8 border-t border-ink/15">
          <h2 className="font-display text-xl font-semibold mb-2">邮箱验证码找回</h2>
          <p className="text-sm text-ink/60 mb-4">验证码将发送到 {user.email}</p>

          {!codeSent ? (
            <button
              type="button"
              onClick={sendResetCode}
              disabled={resetLoading}
              className="w-full rounded-full border-[1.5px] border-ink bg-cream px-4 py-3 text-sm font-semibold shadow-[2px_2px_0_rgba(18,18,15,0.9)] hover:-translate-y-0.5 transition-transform disabled:opacity-40"
            >
              {resetLoading ? "发送中…" : "发送验证码"}
            </button>
          ) : (
            <form onSubmit={onResetSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1.5">验证码</label>
                <input
                  type="text"
                  required
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)] tracking-[0.3em]"
                  placeholder="6 位数字"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5">新密码</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)]"
                  placeholder="至少 8 位"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5">确认新密码</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetPassword2}
                  onChange={(e) => setResetPassword2(e.target.value)}
                  className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)]"
                />
              </div>
              <button
                type="submit"
                disabled={resetLoading}
                className="w-full bg-ink text-lime font-semibold rounded-full px-4 py-3 text-sm hover:-translate-y-0.5 transition-transform disabled:opacity-40 border-2 border-ink"
              >
                {resetLoading ? "重置中…" : "用验证码重置密码"}
              </button>
            </form>
          )}

          {resetError && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2 mt-4">{resetError}</p>
          )}
          {resetInfo && (
            <p className="text-sm text-ink/80 bg-lime/40 border border-ink/20 rounded-xl px-4 py-2 mt-4">{resetInfo}</p>
          )}
        </div>
      )}
    </div>
  );
}
