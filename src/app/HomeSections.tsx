"use client";

import { useEffect, useState } from "react";
import { HZ_LABEL } from "@/lib/checkpoint-horizons";

interface HotToken {
  key: string;
  address: string | null;
  chain: string;
  symbol: string;
  name: string | null;
  venue: "dex" | "cex";
  count: number;
  lastPrice: number | null;
}

interface DanmuItem {
  id: number;
  symbol: string | null;
  text: string;
  sentiment: "positive" | "neutral";
  seed: boolean;
}

interface Stats {
  total: number;
  checked: number;
  redCount: number;
  redCorrect: number;
  yellowCount: number;
  yellowCorrect: number;
  greenCount: number;
  greenCorrect: number;
  overallAccuracy: number;
}

interface NewListingTierStat {
  tier: "d1" | "d3" | "d7";
  total: number;
  checked: number;
  ruggedOrCrashed: number;
  accuracy: number;
}

interface NewListingStats {
  total: number;
  checked: number;
  accuracy: number;
  highRiskCount: number;
  highRiskRugged: number;
  tiers: NewListingTierStat[];
}

interface HorizonStat {
  horizon: string;
  checked: number;
  correct: number;
  pending: number;
  accuracy: number;
}

interface CheckpointStats {
  category: string;
  horizons: HorizonStat[];
  weightedA: number;
  weightedB: number;
  totalChecked: number;
  totalPending: number;
}

function hotLink(t: HotToken): string {
  if (t.venue === "cex") return `/report/cex/${encodeURIComponent(t.symbol)}`;
  if (t.address) return `/report/${encodeURIComponent(t.address)}?chain=${t.chain}`;
  return "#";
}

export default function HomeSections() {
  return (
    <section className="bg-cream border-t-2 border-ink">
      <div className="max-w-5xl mx-auto px-5 pt-6 pb-16 space-y-16">
        <DanmuWall />
        <div className="grid md:grid-cols-2 gap-10">
          <HotList />
          <TrackStats />
        </div>
        <NewListingRadar />
        <HowItWorks />
      </div>
    </section>
  );
}
function DanmuWall() {
  const [danmu, setDanmu] = useState<DanmuItem[]>([]);
  useEffect(() => {
    fetch("/api/danmu")
      .then((r) => r.json())
      .then((d) => setDanmu(d.danmu || []))
      .catch(() => {});
  }, []);
  if (danmu.length === 0) return null;
  const row = [...danmu, ...danmu];
  return (
    <div>
      <h2 className="font-display text-2xl md:text-3xl text-ink mb-5">大家在说</h2>
      <div className="relative overflow-hidden marquee-mask">
        <div className="flex gap-3 w-max marquee-track">
          {row.map((d, i) => (
            <span
              key={`${d.id}-${i}`}
              className="shrink-0 bg-cream border-2 border-ink rounded-full px-4 py-2 text-sm text-ink/90 shadow-[2px_2px_0_var(--ink)]"
            >
              {d.symbol && <b className="text-ink">${d.symbol}</b>} {d.text}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
// [HOT]
function HotList() {
  const [tokens, setTokens] = useState<HotToken[]>([]);
  useEffect(() => {
    fetch("/api/hot")
      .then((r) => r.json())
      .then((d) => setTokens(d.tokens || []))
      .catch(() => {});
  }, []);
  return (
    <div>
      <h2 className="font-display text-2xl md:text-3xl text-ink mb-5">热门查询</h2>
      {tokens.length === 0 ? (
        <p className="text-sm text-ink/50">还没有查询记录，快来分析第一个代币。</p>
      ) : (
        <ol className="space-y-2">
          {tokens.map((t, i) => (
            <li key={t.key}>
              <a
                href={hotLink(t)}
                className="flex items-center gap-3 bg-cream border-2 border-ink rounded-2xl px-4 py-2.5 hover:shadow-[3px_3px_0_var(--ink)] transition-shadow"
              >
                <span className="font-display text-lg w-6 text-ink/40">{i + 1}</span>
                <span className="font-semibold text-ink">{t.symbol}</span>
                {t.venue === "cex" && (
                  <span className="text-[10px] border border-ink rounded-full px-1.5 py-0.5">bStock</span>
                )}
                <span className="text-xs text-ink/50 uppercase ml-auto">{t.chain}</span>
                <span className="text-xs text-ink/70 tabular-nums">{t.count} 次</span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
function TrackStats() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [cp, setCp] = useState<CheckpointStats | null>(null);
  useEffect(() => {
    fetch("/api/trackrecord")
      .then((r) => r.json())
      .then((d) => {
        // Prefer trending-only stats; fall back to overall for older data.
        setStats(d.trendingStats?.total ? d.trendingStats : d.stats || null);
        setCp(d.checkpoints?.trending || null);
      })
      .catch(() => {});
  }, []);
  return (
    <div>
      <h2 className="font-display text-2xl md:text-3xl text-ink mb-5">热门战绩</h2>
      <div className="bg-cream border-2 border-ink rounded-2xl p-5 shadow-[3px_3px_0_var(--ink)]">
        <div className="flex items-end gap-2">
          <span className="font-display text-5xl text-ink">
            {stats ? stats.overallAccuracy : "—"}
          </span>
          <span className="text-lg text-ink/60 mb-1">% 命中率</span>
        </div>
        <p className="text-xs text-ink/50 mt-1">
          热门币预测：已复盘 {stats?.checked ?? 0} / 共 {stats?.total ?? 0} 次（10 周期方向 ±5%，校准胜率驱动）
        </p>
        <div className="grid grid-cols-3 gap-2 mt-4">
          <StatCell label="红灯" c={stats?.redCorrect} n={stats?.redCount} color="text-red-600" />
          <StatCell label="黄灯" c={stats?.yellowCorrect} n={stats?.yellowCount} color="text-amber-600" />
          <StatCell label="绿灯" c={stats?.greenCorrect} n={stats?.greenCount} color="text-green-600" />
        </div>
        <HorizonPanel cp={cp} />
        <a href="/records" className="inline-block mt-4 text-sm font-semibold text-ink underline underline-offset-4">
          查看完整战绩榜 →
        </a>
      </div>
    </div>
  );
}

function NewListingRadar() {
  const [ns, setNs] = useState<NewListingStats | null>(null);
  const [cp, setCp] = useState<CheckpointStats | null>(null);
  useEffect(() => {
    fetch("/api/trackrecord")
      .then((r) => r.json())
      .then((d) => {
        setNs(d.newListingStats || null);
        setCp(d.checkpoints?.newlisting || null);
      })
      .catch(() => {});
  }, []);

  const tierLabel: Record<string, string> = { d1: "≤1天", d3: "≤3天", d7: "≤7天" };
  return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <h2 className="font-display text-2xl md:text-3xl text-ink">打新雷达</h2>
        <span className="text-[11px] bg-red-600 text-white rounded-full px-2 py-0.5 font-medium">
          高风险 · 仅排雷参考
        </span>
      </div>
      <div className="bg-cream border-2 border-ink rounded-2xl p-5 shadow-[3px_3px_0_var(--ink)]">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          <div>
            <div className="flex items-end gap-2">
              <span className="font-display text-5xl text-ink">{ns ? ns.accuracy : "—"}</span>
              <span className="text-lg text-ink/60 mb-1">% 排雷命中</span>
            </div>
            <p className="text-xs text-ink/50 mt-1">
              验证「风险预警是否应验」：已复盘 {ns?.checked ?? 0} / 共 {ns?.total ?? 0} 个新币
            </p>
          </div>
          <div className="border-l border-ink/15 pl-6">
            <div className="font-display text-2xl text-red-600">
              {ns?.highRiskRugged ?? 0}/{ns?.highRiskCount ?? 0}
            </div>
            <p className="text-[11px] text-ink/50">判高危后确实崩盘/归零</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 mt-4">
          {(ns?.tiers ?? [{ tier: "d1" }, { tier: "d3" }, { tier: "d7" }] as NewListingTierStat[]).map((t) => (
            <div key={t.tier} className="text-center border border-ink/15 rounded-xl py-2">
              <div className="font-display text-xl text-ink">{t.accuracy ?? 0}%</div>
              <div className="text-[11px] text-ink/50">
                {tierLabel[t.tier]}（{t.checked ?? 0}/{t.total ?? 0}）
              </div>
              {(t.ruggedOrCrashed ?? 0) > 0 && (
                <div className="text-[10px] text-red-500 mt-0.5">崩 {t.ruggedOrCrashed}</div>
              )}
            </div>
          ))}
        </div>
        <HorizonPanel cp={cp} />
        <p className="text-[11px] text-ink/40 mt-3 leading-relaxed">
          打新仍以排雷为主；同时入库 10 周期方向预测（±5%），短周期先出结果，7 天为总证明。
        </p>
      </div>
    </div>
  );
}

function StatCell({ label, c, n, color }: { label: string; c?: number; n?: number; color: string }) {
  return (
    <div className="text-center border border-ink/15 rounded-xl py-2">
      <div className={`font-display text-xl ${color}`}>
        {c ?? 0}/{n ?? 0}
      </div>
      <div className="text-[11px] text-ink/50">{label}</div>
    </div>
  );
}

const HORIZON_LABEL = HZ_LABEL;

/** Per-horizon accuracy bars + A/B weighted totals. */
function HorizonPanel({ cp }: { cp: CheckpointStats | null }) {
  if (!cp || cp.horizons.length === 0) return null;
  return (
    <div className="mt-4 border-t border-ink/10 pt-4">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-semibold text-ink/70">分周期准确率（±5%）</span>
        <span className="text-[11px] text-ink/40">
          已验证 {cp.totalChecked} · 待验证 {cp.totalPending}
        </span>
      </div>
      <div className="space-y-1.5">
        {cp.horizons.map((h) => (
          <div key={h.horizon} className="flex items-center gap-2">
            <span className="text-[11px] text-ink/60 w-10 shrink-0">{HORIZON_LABEL[h.horizon] || h.horizon}</span>
            <div className="flex-1 h-3 bg-ink/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-lime rounded-full transition-all duration-700"
                style={{ width: `${h.checked > 0 ? h.accuracy : 0}%` }}
              />
            </div>
            <span className="text-[11px] text-ink/70 tabular-nums w-16 text-right shrink-0">
              {h.checked > 0 ? `${h.accuracy}%` : "—"} ({h.checked})
            </span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 mt-3">
        <div className="text-center border border-ink/15 rounded-xl py-2">
          <div className="font-display text-2xl text-ink">{cp.weightedA}%</div>
          <div className="text-[10px] text-ink/50">加权A · 长周期为重（严谨胜率）</div>
        </div>
        <div className="text-center border border-ink/15 rounded-xl py-2">
          <div className="font-display text-2xl text-ink">{cp.weightedB}%</div>
          <div className="text-[10px] text-ink/50">加权B · 短周期为重（时效性）</div>
        </div>
      </div>
    </div>
  );
}
function HowItWorks() {
  const steps = [
    { n: "01", t: "贴地址或搜名字", d: "支持合约地址、代币名字/符号，自动识别链和交易所。" },
    { n: "02", t: "七维规则打分", d: "合约风险、流动性、持仓分布等多维度确定性评分，红黄绿灯。" },
    { n: "03", t: "AI 讲人话", d: "把链上数据翻译成结论和风险提示，股票代币还有锚定分析。" },
  ];
  return (
    <div>
      <h2 className="font-display text-2xl md:text-3xl text-ink mb-5">怎么用</h2>
      <div className="grid md:grid-cols-3 gap-4">
        {steps.map((s) => (
          <div key={s.n} className="bg-lime border-2 border-ink rounded-2xl p-5 shadow-[3px_3px_0_var(--ink)]">
            <div className="font-display text-3xl text-ink/30">{s.n}</div>
            <div className="font-semibold text-ink mt-2">{s.t}</div>
            <p className="text-sm text-ink/70 mt-1">{s.d}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
