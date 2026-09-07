"use client";

import { useEffect, useState } from "react";

type User = { id: string; email: string; emailVerified: boolean };

export default function SiteNav() {
  const [user, setUser] = useState<User | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => setUser(d.user || null))
      .catch(() => setUser(null));
  }, []);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    window.location.href = "/";
  }

  return (
    <nav className="relative z-50 flex items-center justify-between px-6 md:px-10 lg:px-14 py-4 w-full">
      <a href="/" className="font-display text-2xl font-semibold tracking-tight">
        Alpha<span className="italic">Scan</span>
      </a>

      <div className="flex items-center gap-2 md:gap-3">
        <a
          href="/records"
          className="pill nav-attn px-5 py-2.5 text-base tracking-wide"
        >
          战绩榜
        </a>

        {user ? (
          <div
            className="relative anim-pop"
            style={{ animationDelay: "0.18s" }}
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => setOpen(false)}
          >
            <button
              type="button"
              className="inline-flex items-center rounded-full border-[1.5px] border-ink bg-cream px-5 py-2.5 text-base font-semibold tracking-wide text-ink shadow-[2px_2px_0_rgba(18,18,15,0.9)] hover:-translate-y-0.5 transition-transform"
              aria-expanded={open}
            >
              我的
            </button>

            <div
              className={`absolute right-0 top-full pt-2 z-50 transition-all duration-150 ${
                open ? "opacity-100 visible translate-y-0" : "opacity-0 invisible -translate-y-1 pointer-events-none"
              }`}
            >
              <div className="min-w-[160px] rounded-2xl border-[1.5px] border-ink bg-cream shadow-[3px_3px_0_rgba(18,18,15,0.9)] overflow-hidden py-1">
                <a href="/account" className="block px-4 py-2.5 text-sm font-medium hover:bg-lime transition-colors">
                  账号设置
                </a>
                <a href="/me/records" className="block px-4 py-2.5 text-sm font-medium hover:bg-lime transition-colors">
                  我的战绩
                </a>
                <a href="/watchlist" className="block px-4 py-2.5 text-sm font-medium hover:bg-lime transition-colors">
                  收藏 / 自选
                </a>
                <div className="my-1 border-t border-ink/15" />
                <button
                  type="button"
                  onClick={logout}
                  className="w-full text-left px-4 py-2.5 text-sm font-medium hover:bg-lime transition-colors"
                >
                  退出
                </button>
              </div>
            </div>
          </div>
        ) : (
          <a
            href="/login"
            className="inline-flex items-center rounded-full border-[1.5px] border-ink bg-cream px-5 py-2.5 text-base font-semibold tracking-wide text-ink shadow-[2px_2px_0_rgba(18,18,15,0.9)] hover:-translate-y-0.5 transition-transform anim-pop"
            style={{ animationDelay: "0.18s" }}
          >
            登录
          </a>
        )}
      </div>
    </nav>
  );
}
