"use client";

import { useEffect, useState } from "react";

type RecordItem = {
  id: string;
  symbol: string;
  name: string;
  chain: string;
  address: string;
  venue?: string;
  analyzedAt: number;
  overallScore: number;
  overallVerdict: string;
  priceChangePct?: number;
};

const verdictLabel: Record<string, string> = {
  red: "高风险",
  yellow: "观望",
  green: "相对安全",
};

export default function MyRecordsPage() {
  const [records, setRecords] = useState<RecordItem[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/me/records")
      .then(async (r) => {
        if (r.status === 401) {
          window.location.href = "/login";
          return null;
        }
        return r.json();
      })
      .then((d) => {
        if (d) setRecords(d.records || []);
      })
      .catch(() => setError("加载失败"));
  }, []);

  if (error) {
    return <div className="max-w-3xl mx-auto px-5 py-12 text-sm text-red-700">{error}</div>;
  }

  if (!records) {
    return <div className="max-w-3xl mx-auto px-5 py-12 text-center text-sm text-ink/50">加载中…</div>;
  }

  return (
    <div className="max-w-3xl mx-auto px-5 py-12">
      <h1 className="font-display text-3xl font-semibold mb-2">我的战绩</h1>
      <p className="text-sm text-ink/60 mb-8">你登录后查询过的币会出现在这里（与日常热门/打新池分开）</p>

      {records.length === 0 ? (
        <p className="text-sm text-ink/50">还没有记录。去首页分析一个币试试。</p>
      ) : (
        <ul className="space-y-3">
          {records.map((r) => {
            const href =
              r.venue === "cex" || r.chain === "cex" || !r.address
                ? `/report/cex/${encodeURIComponent(r.symbol)}`
                : `/report/${encodeURIComponent(r.address)}?chain=${r.chain}`;
            return (
              <li key={r.id}>
                <a
                  href={href}
                  className="flex items-center justify-between gap-4 rounded-2xl border-[1.5px] border-ink/20 bg-white px-4 py-3 hover:border-ink hover:shadow-[2px_2px_0_var(--ink)] transition-all"
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {r.symbol} <span className="text-ink/40 font-normal text-sm">{r.name}</span>
                    </div>
                    <div className="text-xs text-ink/50 mt-0.5">
                      {new Date(r.analyzedAt).toLocaleString()} · {r.chain || r.venue}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-medium">{verdictLabel[r.overallVerdict] || r.overallVerdict}</div>
                    <div className="text-xs text-ink/50">评分 {r.overallScore}</div>
                  </div>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
