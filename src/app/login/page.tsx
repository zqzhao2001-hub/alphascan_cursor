"use client";

import { Suspense, FormEvent, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

type Mode = "login" | "register" | "reset";

function LoginForm() {
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [needsVerify, setNeedsVerify] = useState(false);

  useEffect(() => {
    if (params.get("verified") === "1") {
      setInfo("邮箱验证成功，请登录");
      setMode("login");
    }
    const err = params.get("error");
    if (err) setError(decodeURIComponent(err));
  }, [params]);

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
    setInfo("");
    setNeedsVerify(false);
    setCodeSent(false);
    setCode("");
    if (next !== "register") setPassword2("");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    setInfo("");
    setNeedsVerify(false);

    try {
      if (mode === "reset") {
        if (!codeSent) {
          const res = await fetch("/api/auth/forgot-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
          });
          const data = await res.json();
          if (!res.ok) {
            setError(data.error || "发送失败");
            return;
          }
          setCodeSent(true);
          setInfo(data.message || "验证码已发送，请查收邮件");
          return;
        }

        if (password !== password2) {
          setError("两次输入的新密码不一致");
          return;
        }
        const res = await fetch("/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            code,
            newPassword: password,
            newPasswordConfirm: password2,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "重置失败");
          return;
        }
        setInfo("密码已重置，请登录");
        setPassword("");
        setPassword2("");
        setCode("");
        setCodeSent(false);
        setMode("login");
        return;
      }

      if (mode === "register" && password !== password2) {
        setError("两次输入的密码不一致");
        return;
      }

      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, passwordConfirm: password2 }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "操作失败");
        if (data.code === "unverified") setNeedsVerify(true);
        return;
      }

      if (mode === "register") {
        setInfo("注册成功，验证邮件已发送，请查收后登录");
        setMode("login");
        setPassword("");
        setPassword2("");
        return;
      }

      window.location.href = "/";
    } catch {
      setError("网络错误，请重试");
    } finally {
      setLoading(false);
    }
  }

  async function resendVerify() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/resend-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "发送失败");
        return;
      }
      setInfo("验证邮件已重新发送");
      setNeedsVerify(false);
    } catch {
      setError("网络错误，请重试");
    } finally {
      setLoading(false);
    }
  }

  const title = mode === "login" ? "登录" : mode === "register" ? "注册" : "找回密码";
  const subtitle =
    mode === "login"
      ? "使用邮箱和密码登录 AlphaScan"
      : mode === "register"
        ? "注册后需验证邮箱才能登录"
        : codeSent
          ? "输入验证码和新密码"
          : "输入注册邮箱，发送重置验证码";

  return (
    <div className="max-w-md mx-auto px-5 py-12">
      <h1 className="font-display text-3xl md:text-4xl font-semibold text-center mb-2">{title}</h1>
      <p className="text-center text-sm text-ink/60 mb-8">{subtitle}</p>

      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1.5">邮箱</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)] transition-shadow"
            placeholder="you@example.com"
            autoComplete="email"
            disabled={mode === "reset" && codeSent}
          />
        </div>

        {mode === "reset" && codeSent && (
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
              className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)] transition-shadow tracking-[0.3em]"
              placeholder="6 位数字"
            />
          </div>
        )}

        {(mode !== "reset" || codeSent) && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-sm font-medium">
                {mode === "reset" ? "新密码" : "密码"}
              </label>
              {mode === "login" && (
                <button
                  type="button"
                  className="text-xs text-ink/60 underline hover:text-ink"
                  onClick={() => switchMode("reset")}
                >
                  忘记密码？
                </button>
              )}
            </div>
            <input
              type="password"
              required={mode !== "reset" || codeSent}
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)] transition-shadow"
              placeholder="至少 8 位"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
            />
          </div>
        )}

        {(mode === "register" || (mode === "reset" && codeSent)) && (
          <div>
            <label className="block text-sm font-medium mb-1.5">
              {mode === "reset" ? "确认新密码" : "确认密码"}
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password2}
              onChange={(e) => setPassword2(e.target.value)}
              className="w-full bg-white border-2 border-ink rounded-full px-5 py-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)] transition-shadow"
              placeholder="再输入一遍密码"
              autoComplete="new-password"
            />
          </div>
        )}

        {error && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2">{error}</p>}
        {info && <p className="text-sm text-ink/80 bg-lime/40 border border-ink/20 rounded-xl px-4 py-2">{info}</p>}

        {needsVerify && (
          <button
            type="button"
            onClick={resendVerify}
            disabled={loading || !email}
            className="w-full text-sm underline text-ink/70 hover:text-ink disabled:opacity-40"
          >
            重新发送验证邮件
          </button>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full bg-ink text-lime font-semibold rounded-full px-4 py-3 text-sm uppercase tracking-wide hover:-translate-y-0.5 transition-transform disabled:opacity-40 border-2 border-ink"
        >
          {loading
            ? "处理中…"
            : mode === "login"
              ? "登录"
              : mode === "register"
                ? "注册"
                : codeSent
                  ? "重置密码"
                  : "发送验证码"}
        </button>
      </form>

      <p className="text-center text-sm text-ink/60 mt-6">
        {mode === "login" ? (
          <>
            还没有账号？{" "}
            <button type="button" className="underline text-ink font-medium" onClick={() => switchMode("register")}>
              去注册
            </button>
          </>
        ) : (
          <>
            想起密码了？{" "}
            <button type="button" className="underline text-ink font-medium" onClick={() => switchMode("login")}>
              去登录
            </button>
          </>
        )}
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="max-w-md mx-auto px-5 py-12 text-center text-sm text-ink/50">加载中…</div>}>
      <LoginForm />
    </Suspense>
  );
}
