"use client";

import { FormEvent, useEffect, useState } from "react";

type WatchItem = {
  id: number;
  venue: "dex" | "cex";
  chain: string | null;
  address: string | null;
  symbol: string;
  name: string | null;
  createdAt: number;
};

export default function WatchlistPage() {
  const [items, setItems] = useState<WatchItem[] | null>(null);
  const [symbol, setSymbol] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    const res = await fetch("/api/watchlist");
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    const data = await res.json();
    setItems(data.items || []);
  }

  useEffect(() => {
    load().catch(() => setError("加载失败"));
  }, []);

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    if (!symbol.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: symbol.trim(), venue: "cex" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "添加失败");
        return;
      }
      setSymbol("");
      await load();
    } catch {
      setError("网络错误");
    } finally {
      setLoading(false);
    }
  }

  async function onRemove(id: number) {
    await fetch(`/api/watchlist?id=${id}`, { method: "DELETE" });
    await load();
  }

  if (!items) {
    return <div className="max-w-3xl mx-auto px-5 py-12 text-center text-sm text-ink/50">加载中…</div>;
  }

  return (
    <div className="max-w-3xl mx-auto px-5 py-12">
      <h1 className="font-display text-3xl font-semibold mb-2">收藏 / 自选</h1>
      <p className="text-sm text-ink/60 mb-8">先支持按代币符号加入自选，后续可从报告页一键收藏</p>

      <form onSubmit={onAdd} className="flex gap-3 mb-8">
        <input
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          placeholder="例如 BTC、SOL"
          className="flex-1 bg-white border-2 border-ink rounded-full px-5 py-2.5 text-sm focus:outline-none focus:shadow-[3px_3px_0_var(--ink)]"
        />
        <button
          type="submit"
          disabled={loading}
          className="pill px-5 py-2.5 text-sm hover:-translate-y-0.5 transition-transform disabled:opacity-40"
        >
          {loading ? "添加中…" : "加入自选"}
        </button>
      </form>

      {error && <p className="text-sm text-red-700 mb-4">{error}</p>}

      {items.length === 0 ? (
        <p className="text-sm text-ink/50">还没有自选。</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-4 rounded-2xl border-[1.5px] border-ink/20 bg-white px-4 py-3"
            >
              <div>
                <div className="font-semibold">{item.symbol}</div>
                <div className="text-xs text-ink/50">
                  {item.name || item.venue} · {new Date(item.createdAt).toLocaleDateString()}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {item.address ? (
                  <a
                    href={`/report/${encodeURIComponent(item.address)}?chain=${item.chain || "solana"}`}
                    className="text-sm underline"
                  >
                    查看
                  </a>
                ) : (
                  <a href={`/report/cex/${encodeURIComponent(item.symbol)}`} className="text-sm underline">
                    查看
                  </a>
                )}
                <button type="button" onClick={() => onRemove(item.id)} className="text-sm text-ink/50 hover:text-ink">
                  移除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
