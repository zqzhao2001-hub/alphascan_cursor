"use client";

import { useEffect, useState } from "react";
import type { TokenReport } from "@/lib/types";
import { buildEmbedUrl, resolveGtNetwork } from "@/lib/kline-networks";
import type { IndicatorSignal } from "@/lib/kline-indicators";

interface KlineAiResult {
  oneLiner: string;
  stage: string;
  traditionalTake: string;
  cryptoTake: string;
  watchpoints: string[];
  ifEnter: string;
}

interface KlineAnalysisPayload {
  network: string;
  poolAddress: string;
  embedUrl: string;
  timeframe: string;
  candleCount: number;
  stage: string;
  riskScore: number;
  summary: string;
  signals: IndicatorSignal[];
}

const statusColor = {
  ok: "text-green-700",
  warn: "text-amber-700",
  danger: "text-red-700",
  info: "text-ink/60",
};

export function KlineChartCard({
  report,
  hideTitle = false,
}: {
  report: TokenReport;
  hideTitle?: boolean;
}) {
  const dex = report.rawData?.dexscreener as
    | { pairAddress?: string; chainId?: string }
    | undefined;
  const network = resolveGtNetwork(report.chain, dex?.chainId);
  const pool = dex?.pairAddress;
  if (!network || !pool) {
    return (
      <div className="bg-white border border-ink/15 rounded-lg p-4 h-full min-h-[360px] flex items-center justify-center text-sm text-ink/50">
        暂无可用交易对，无法嵌入 K 线
      </div>
    );
  }
  const src = buildEmbedUrl(network, pool);
  return (
    <div className="bg-white border border-ink/15 rounded-lg overflow-hidden h-full min-h-[560px] lg:min-h-[calc(100vh-8rem)] flex flex-col">
      {!hideTitle && (
        <div className="flex items-center justify-between px-3 py-2 border-b border-ink/10 shrink-0">
          <span className="text-xs font-medium uppercase tracking-wide text-ink/45">K 线</span>
          <a
            href={`https://www.geckoterminal.com/${network}/pools/${pool}`}
            target="_blank"
            rel="noreferrer"
            className="text-[11px] text-ink/50 hover:text-ink underline"
          >
            在 GeckoTerminal 打开
          </a>
        </div>
      )}
      {hideTitle && (
        <div className="flex justify-end px-3 py-1.5 border-b border-ink/10 shrink-0">
          <a
            href={`https://www.geckoterminal.com/${network}/pools/${pool}`}
            target="_blank"
            rel="noreferrer"
            className="text-[11px] text-ink/50 hover:text-ink underline"
          >
            在 GeckoTerminal 打开
          </a>
        </div>
      )}
      <iframe
        title="kline"
        src={src}
        className="w-full flex-1 min-h-[520px] lg:min-h-0 bg-white"
        allow="clipboard-write"
        allowFullScreen
      />
    </div>
  );
}

export function KlineAiPanel({ report }: { report: TokenReport }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<KlineAnalysisPayload | null>(null);
  const [ai, setAi] = useState<KlineAiResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch("/api/kline-analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ report }),
    })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "分析失败");
        return j as { analysis: KlineAnalysisPayload; ai: KlineAiResult };
      })
      .then((j) => {
        if (cancelled) return;
        setAnalysis(j.analysis);
        setAi(j.ai);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e.message || e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [report]);

  const traditional = analysis?.signals.filter((s) => s.group === "traditional") || [];
  const crypto = analysis?.signals.filter((s) => s.group === "crypto") || [];

  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xs font-medium uppercase tracking-wide text-ink/40">K 线 AI 分析</h2>
        {analysis && (
          <span className="text-xs text-ink/45 tabular-nums">
            盘面 {analysis.riskScore}/100 · {analysis.timeframe} · {analysis.candleCount} 根
          </span>
        )}
      </div>

      {loading && (
        <div className="bg-white border border-ink/15 rounded-lg p-4 text-sm text-ink/50">盘面指标计算中…</div>
      )}
      {error && !loading && (
        <div className="bg-white border border-ink/15 rounded-lg p-4 text-sm text-red-600">{error}</div>
      )}

      {!loading && !error && ai && analysis && (
        <div className="space-y-3">
          <div className="bg-white border border-ink/15 rounded-lg p-4">
            <p className="text-xs text-ink/50 mb-1">一句话盘面</p>
            <p className="text-lg font-semibold tracking-tight">{ai.oneLiner}</p>
            <p className="text-xs text-ink/45 mt-2">阶段：{ai.stage || analysis.stage}</p>
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            <div className="bg-white border border-ink/15 rounded-lg p-4">
              <p className="text-xs text-ink/50 mb-1">传统指标解读</p>
              <p className="text-sm text-ink/80 leading-relaxed">{ai.traditionalTake}</p>
            </div>
            <div className="bg-white border border-ink/15 rounded-lg p-4">
              <p className="text-xs text-ink/50 mb-1">加密盘口解读</p>
              <p className="text-sm text-ink/80 leading-relaxed">{ai.cryptoTake}</p>
            </div>
          </div>

          <div className="bg-white border border-ink/15 rounded-lg p-4">
            <p className="text-xs text-ink/50 mb-2">关注点</p>
            <ul className="space-y-1.5 text-sm text-ink/80">
              {ai.watchpoints.map((w, i) => (
                <li key={i}>• {w}</li>
              ))}
            </ul>
            <p className="text-xs text-ink/50 mt-3 pt-3 border-t border-ink/10">{ai.ifEnter}</p>
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            <SignalGroup title="传统指标" signals={traditional} />
            <SignalGroup title="加密指标" signals={crypto} />
          </div>
        </div>
      )}
    </section>
  );
}

function SignalGroup({ title, signals }: { title: string; signals: IndicatorSignal[] }) {
  return (
    <div className="bg-white border border-ink/15 rounded-lg p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink/40 mb-3">{title}</p>
      <ul className="space-y-2.5">
        {signals.map((s) => (
          <li key={s.key} className="text-xs">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium text-ink">{s.label}</span>
              <span className={`tabular-nums shrink-0 ${statusColor[s.status]}`}>{s.value}</span>
            </div>
            <p className="text-ink/45 mt-0.5 leading-relaxed">{s.detail}</p>
          </li>
        ))}
        {signals.length === 0 && <li className="text-ink/40">暂无数据</li>}
      </ul>
    </div>
  );
}
