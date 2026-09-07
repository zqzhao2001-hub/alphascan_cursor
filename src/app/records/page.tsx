"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listedAgoLabel } from "@/lib/listed-ago";
import {
  ALL_HORIZONS,
  HORIZON_MS,
  HORIZONS_BY_CATEGORY,
  HZ_LABEL,
  type Horizon,
} from "@/lib/checkpoint-horizons";

interface CheckpointPoint {
  horizon: string;
  dueAt: number;
  checkedAt: number | null;
  priceAtCheck: number | null;
  priceChangePct: number | null;
  correct: boolean | null;
  predDirection?: string | null;
  predConfidence?: number | null;
}

interface TrackRecord {
  id: string;
  address: string;
  chain: string;
  symbol: string;
  name: string;
  analyzedAt: number;
  priceAtAnalysis: number;
  overallScore: number;
  overallVerdict: "red" | "yellow" | "green";
  vetoed: boolean;
  checkedAt?: number;
  priceAtCheck?: number;
  priceChangePct?: number;
  outcome?: string;
  prediction_correct?: boolean;
  category?: string;
  ageTier?: string | null;
  riskVerdict?: string | null;
  checkpoints?: CheckpointPoint[];
  tags?: string[];
  listedAt?: number | null;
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

interface TrackStats {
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

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayRange(ymd: string): { from: number; to: number } {
  const [y, m, d] = ymd.split("-").map(Number);
  const from = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  const to = new Date(y, m - 1, d + 1, 0, 0, 0, 0).getTime();
  return { from, to };
}

const HZ_ORDER = ALL_HORIZONS as string[];

function sortByHorizon(points: CheckpointPoint[]): CheckpointPoint[] {
  return [...points].sort(
    (a, b) => HZ_ORDER.indexOf(a.horizon) - HZ_ORDER.indexOf(b.horizon)
  );
}

function dirLabel(d?: string | null): string {
  if (d === "up") return "涨";
  if (d === "down") return "跌";
  if (d === "flat") return "平";
  return "—";
}

function verifiedPoints(points: CheckpointPoint[]): CheckpointPoint[] {
  return sortByHorizon(points).filter((p) => p.checkedAt != null && p.priceChangePct != null);
}

function latestVerifiedCheckpoint(points: CheckpointPoint[]): {
  pct: number;
  horizon: string;
  label: string;
} | null {
  const verified = verifiedPoints(points);
  if (verified.length === 0) return null;
  const last = verified[verified.length - 1];
  return {
    pct: last.priceChangePct as number,
    horizon: last.horizon,
    label: HZ_LABEL[last.horizon] || last.horizon,
  };
}

function horizonsForCategory(category?: string | null): Horizon[] {
  if (category && HORIZONS_BY_CATEGORY[category]) return HORIZONS_BY_CATEGORY[category];
  return ALL_HORIZONS;
}

function maxHorizonMs(_category?: string | null): number {
  return HORIZON_MS["7d"];
}

function fullRangeLabel(_category?: string | null): string {
  return "5分→7天";
}

function filterPointsForCategory(points: CheckpointPoint[], category?: string | null): CheckpointPoint[] {
  const allowed = new Set(horizonsForCategory(category));
  return sortByHorizon(points.filter((p) => allowed.has(p.horizon as Horizon)));
}

function sparkSpanLabel(points: CheckpointPoint[], category?: string | null): string | null {
  return fullRangeLabel(category);
}

function verifiedThroughLabel(points: CheckpointPoint[], category?: string | null): string | null {
  const ordered = filterPointsForCategory(points, category);
  const verified = verifiedPoints(points.filter((p) => ordered.some((o) => o.horizon === p.horizon)));
  if (verified.length === 0 || ordered.length === 0) return null;
  const lastVerified = verified[verified.length - 1];
  const lastPlanned = ordered[ordered.length - 1];
  if (lastVerified.horizon === lastPlanned.horizon) return null;
  const label = HZ_LABEL[lastVerified.horizon] || lastVerified.horizon;
  return `已验至${label}`;
}

export default function RecordsPage() {
  const [records, setRecords] = useState<TrackRecord[]>([]);
  const [stats, setStats] = useState<TrackStats | null>(null);
  const [cpTrending, setCpTrending] = useState<CheckpointStats | null>(null);
  const [cpNew, setCpNew] = useState<CheckpointStats | null>(null);
  const [cpManual, setCpManual] = useState<CheckpointStats | null>(null);
  const [day, setDay] = useState(() => toYmd(new Date()));
  const [now, setNow] = useState(() => Date.now());
  const [pool, setPool] = useState<"trending" | "newlisting" | "manual">("trending");

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const today = useMemo(() => toYmd(new Date()), []);
  const yesterday = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return toYmd(d);
  }, []);

  const load = useCallback((data: Record<string, unknown>) => {
    setStats(data.stats as TrackStats);
    setRecords((data.recentRecords as TrackRecord[]) || []);
    const cp = data.checkpoints as {
      trending?: CheckpointStats;
      newlisting?: CheckpointStats;
      manual?: CheckpointStats;
    } | undefined;
    setCpTrending(cp?.trending || null);
    setCpNew(cp?.newlisting || null);
    setCpManual(cp?.manual || null);
  }, []);

  const fetchDay = useCallback(
    (ymd: string) => {
      const { from, to } = dayRange(ymd);
      return fetch(`/api/trackrecord?from=${from}&to=${to}`)
        .then((r) => r.json())
        .then(load)
        .catch(() => {});
    },
    [load]
  );

  useEffect(() => {
    fetchDay(day);
  }, [day, fetchDay]);

  const pctColor = (pct: number | undefined) => {
    if (pct === undefined) return "text-ink/40";
    if (pct <= -60) return "text-red-600";
    if (pct <= -20) return "text-orange-600";
    if (pct <= 20) return "text-ink/60";
    return "text-green-600";
  };

  const trendingList = useMemo(() => records.filter((r) => r.category === "trending"), [records]);
  const newList = useMemo(() => records.filter((r) => r.category === "newlisting"), [records]);
  const manualList = useMemo(() => records.filter((r) => r.category === "manual"), [records]);

  return (
    <div className="max-w-3xl mx-auto px-5 py-10 space-y-6">
      <div>
        <h1 className="font-display text-4xl font-semibold">评分战绩</h1>
        <p className="text-sm text-ink/60 mt-1">
          统一模版：10 周期方向预测（涨≥+5% / 跌≤-5% / 平 |Δ|&lt;5%），到期自动回查
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setDay(today)}
          className={`text-xs border-2 border-ink rounded-full px-3 py-1.5 font-semibold transition-colors ${
            day === today ? "bg-lime text-ink" : "bg-white text-ink/70 hover:bg-lime/40"
          }`}
        >
          今天
        </button>
        <button
          type="button"
          onClick={() => setDay(yesterday)}
          className={`text-xs border-2 border-ink rounded-full px-3 py-1.5 font-semibold transition-colors ${
            day === yesterday ? "bg-lime text-ink" : "bg-white text-ink/70 hover:bg-lime/40"
          }`}
        >
          昨天
        </button>
        <DayPicker value={day} max={today} onChange={setDay} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setPool("trending")}
          className={`text-xs border-2 border-ink rounded-full px-3 py-1.5 font-semibold transition-colors ${
            pool === "trending" ? "bg-lime text-ink" : "bg-white text-ink/70 hover:bg-lime/40"
          }`}
        >
          热门币 {trendingList.length > 0 ? `(${trendingList.length})` : ""}
        </button>
        <button
          type="button"
          onClick={() => setPool("newlisting")}
          className={`text-xs border-2 border-ink rounded-full px-3 py-1.5 font-semibold transition-colors ${
            pool === "newlisting" ? "bg-lime text-ink" : "bg-white text-ink/70 hover:bg-lime/40"
          }`}
        >
          打新雷达 {newList.length > 0 ? `(${newList.length})` : ""}
        </button>
        <button
          type="button"
          onClick={() => setPool("manual")}
          className={`text-xs border-2 border-ink rounded-full px-3 py-1.5 font-semibold transition-colors ${
            pool === "manual" ? "bg-lime text-ink" : "bg-white text-ink/70 hover:bg-lime/40"
          }`}
        >
          用户查询 {manualList.length > 0 ? `(${manualList.length})` : ""}
        </button>
      </div>

      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-center">
          <div className="bg-white border-2 border-ink rounded-2xl p-3 shadow-[3px_3px_0_var(--ink)]">
            <p className="font-display text-2xl text-ink">{stats.total}</p>
            <p className="text-xs text-ink/50">总分析</p>
          </div>
          <div className="bg-white border-2 border-ink rounded-2xl p-3 shadow-[3px_3px_0_var(--ink)]">
            <p className="font-display text-2xl text-ink">{stats.checked}</p>
            <p className="text-xs text-ink/50">已回查</p>
          </div>
          <div className="bg-white border-2 border-ink rounded-2xl p-3 shadow-[3px_3px_0_var(--ink)]">
            <p className="font-display text-2xl text-red-600">
              {stats.redCount > 0 ? `${Math.round((stats.redCorrect / stats.redCount) * 100)}%` : "-"}
            </p>
            <p className="text-xs text-ink/50">
              红灯准确率 ({stats.redCorrect}/{stats.redCount})
            </p>
          </div>
          <div className="bg-white border-2 border-ink rounded-2xl p-3 shadow-[3px_3px_0_var(--ink)]">
            <p className="font-display text-2xl text-green-600">
              {stats.greenCount > 0 ? `${Math.round((stats.greenCorrect / stats.greenCount) * 100)}%` : "-"}
            </p>
            <p className="text-xs text-ink/50">
              绿灯准确率 ({stats.greenCorrect}/{stats.greenCount})
            </p>
          </div>
          <div className="bg-lime border-2 border-ink rounded-2xl p-3 shadow-[3px_3px_0_var(--ink)]">
            <p className="font-display text-2xl text-ink">
              {stats.overallAccuracy > 0 ? `${stats.overallAccuracy}%` : "-"}
            </p>
            <p className="text-xs text-ink/60">综合准确率</p>
          </div>
        </div>
      )}

      {pool === "trending" && cpTrending && (
        <HorizonBoard title="热门币 · 分周期准确率" cp={cpTrending} />
      )}
      {pool === "newlisting" && cpNew && (
        <HorizonBoard title="打新雷达 · 分周期准确率" cp={cpNew} />
      )}
      {pool === "manual" && cpManual && (
        <HorizonBoard title="用户查询 · 分周期准确率" cp={cpManual} />
      )}

      {pool === "trending" ? (
        <RecordSection
          title="热门币"
          records={trendingList}
          emptyText="该日暂无热门币记录。"
          pctColor={pctColor}
          showAge={false}
          now={now}
        />
      ) : pool === "newlisting" ? (
        <RecordSection
          title="打新雷达"
          records={newList}
          emptyText="该日暂无打新记录。"
          pctColor={pctColor}
          showAge
          now={now}
        />
      ) : (
        <RecordSection
          title="用户查询"
          records={manualList}
          emptyText="该日暂无用户查询记录。"
          pctColor={pctColor}
          showAge={false}
          now={now}
        />
      )}

      <div className="text-xs text-ink/50 border-t border-ink/15 pt-4 space-y-1">
        <p>
          结构分（校准/风险）+ 10 周期方向（5m→7d）。判定：涨≥+5%、跌≤-5%、平 |Δ|&lt;5%。预测列到期回查对/错。
        </p>
        <p>数据公开透明，不可修改已存档记录。</p>
      </div>
    </div>
  );
}

function RecordSection({
  title,
  records,
  emptyText,
  pctColor,
  showAge,
  now,
}: {
  title: string;
  records: TrackRecord[];
  emptyText: string;
  pctColor: (pct: number | undefined) => string;
  showAge: boolean;
  now: number;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
        <span className="text-[11px] text-ink/40">{records.length} 条</span>
      </div>
      <div className="space-y-1.5">
        <div className="grid grid-cols-12 gap-2 text-xs text-ink/50 px-3 py-1">
          <span className="col-span-1">判定</span>
          <span className="col-span-2">代币</span>
          <span className="col-span-2">分析价格</span>
          <span className="col-span-1">评分</span>
          <span className="col-span-2 leading-tight">
            分周期趋势
            <span className="block text-[9px] text-ink/35">相对分析价</span>
          </span>
          <span className="col-span-2 leading-tight">
            最新回查
            <span className="block text-[9px] text-ink/35">已满周期涨跌</span>
          </span>
          <span className="col-span-2">预测</span>
        </div>

        {records.map((r) => {
          const latest = latestVerifiedCheckpoint(r.checkpoints ?? []);
          const change = latest?.pct ?? undefined;
          const ageLabel = showAge
            ? listedAgoLabel({ listedAt: r.listedAt, analyzedAt: r.analyzedAt, ageTier: r.ageTier }, now)
            : null;
          return (
            <div
              key={r.id}
              className="grid grid-cols-12 gap-2 items-center bg-white border-2 border-ink rounded-xl px-3 py-2 text-sm"
            >
              <span className="col-span-1">
                <span
                  className={`w-2.5 h-2.5 rounded-full inline-block ${
                    r.overallVerdict === "red"
                      ? "bg-red-500"
                      : r.overallVerdict === "yellow"
                        ? "bg-yellow-500"
                        : "bg-green-500"
                  }`}
                />
              </span>
              <span className="col-span-2 font-medium text-ink">
                <span className="truncate block">{r.symbol}</span>
                {ageLabel && (
                  <span className="text-[9px] text-orange-600 border border-orange-500/50 rounded px-1">
                    {ageLabel}
                  </span>
                )}
                {(r.tags ?? []).length > 0 && (
                  <span className="flex flex-wrap gap-0.5 mt-0.5">
                    {r.tags!.map((tag) => (
                      <span
                        key={tag}
                        className="text-[9px] px-1 py-0.5 rounded border border-ink/20 text-ink/55 bg-[var(--cream)] leading-tight"
                      >
                        {tag}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <span className="col-span-2 text-ink/60 text-xs">${r.priceAtAnalysis.toPrecision(4)}</span>
              <span className="col-span-1 text-ink/60 text-xs">{r.overallScore}</span>
              <span className="col-span-2">
                <Sparkline points={r.checkpoints ?? []} category={r.category} />
              </span>
              <span className={`col-span-2 text-xs ${pctColor(change)}`}>
                {change !== undefined ? (
                  <span className="block leading-tight">
                    <span>{change > 0 ? "+" : ""}{change}%</span>
                    {latest && (
                      <span className="text-[9px] text-ink/45 block">满{latest.label}</span>
                    )}
                  </span>
                ) : (
                  "待回查"
                )}
              </span>
              <span className="col-span-2 text-xs">
                <HorizonProgress points={r.checkpoints ?? []} />
              </span>
            </div>
          );
        })}

        {records.length === 0 && <p className="text-ink/50 text-sm py-3 px-1">{emptyText}</p>}
      </div>
    </div>
  );
}

function DayPicker({
  value,
  max,
  onChange,
}: {
  value: string;
  max: string;
  onChange: (ymd: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(() => {
    const [y, m] = value.split("-").map(Number);
    return { y, m: m - 1 };
  });

  useEffect(() => {
    if (!open) return;
    const [y, m] = value.split("-").map(Number);
    setView({ y, m: m - 1 });
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const cells = useMemo(() => {
    const first = new Date(view.y, view.m, 1);
    const startPad = first.getDay();
    const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
    const list: Array<{ ymd: string; day: number; inMonth: boolean; disabled: boolean } | null> = [];
    for (let i = 0; i < startPad; i++) list.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${view.y}-${String(view.m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      list.push({ ymd, day: d, inMonth: true, disabled: ymd > max });
    }
    return list;
  }, [view, max]);

  const title = `${view.y}年${String(view.m + 1).padStart(2, "0")}月`;
  const canPrev = true;
  const nextMonth = view.m === 11 ? { y: view.y + 1, m: 0 } : { y: view.y, m: view.m + 1 };
  const nextFirst = `${nextMonth.y}-${String(nextMonth.m + 1).padStart(2, "0")}-01`;
  const canNext = nextFirst <= max;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`text-xs border-2 border-ink rounded-full px-3 py-1.5 font-semibold transition-colors inline-flex items-center gap-2 ${
          open ? "bg-lime text-ink" : "bg-white text-ink/70 hover:bg-lime/40"
        }`}
      >
        选日
        <span className="tabular-nums text-ink">{value}</span>
        <span className="w-1.5 h-1.5 rounded-full bg-lime border border-ink/30" aria-hidden />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-2 z-30 w-[260px] bg-white border-2 border-ink rounded-2xl p-3 shadow-[4px_4px_0_var(--ink)]">
          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              disabled={!canPrev}
              onClick={() =>
                setView((v) => (v.m === 0 ? { y: v.y - 1, m: 11 } : { y: v.y, m: v.m - 1 }))
              }
              className="w-7 h-7 rounded-full border-2 border-ink text-ink text-sm font-semibold hover:bg-lime/50 disabled:opacity-30"
            >
              ‹
            </button>
            <span className="text-xs font-semibold text-ink">{title}</span>
            <button
              type="button"
              disabled={!canNext}
              onClick={() =>
                setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }))
              }
              className="w-7 h-7 rounded-full border-2 border-ink text-ink text-sm font-semibold hover:bg-lime/50 disabled:opacity-30"
            >
              ›
            </button>
          </div>

          <div className="grid grid-cols-7 gap-0.5 mb-1">
            {["日", "一", "二", "三", "四", "五", "六"].map((w) => (
              <span key={w} className="text-center text-[10px] text-ink/40 py-1">
                {w}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell, i) => {
              if (!cell) return <span key={`e-${i}`} className="h-8" />;
              const selected = cell.ymd === value;
              return (
                <button
                  key={cell.ymd}
                  type="button"
                  disabled={cell.disabled}
                  onClick={() => {
                    onChange(cell.ymd);
                    setOpen(false);
                  }}
                  className={`relative h-8 rounded-lg text-[11px] font-medium transition-colors disabled:opacity-25 disabled:cursor-not-allowed ${
                    selected ? "text-ink font-semibold" : "text-ink/70 hover:bg-lime/30"
                  }`}
                >
                  {cell.day}
                  {selected && (
                    <span
                      className="absolute left-1/2 -translate-x-1/2 bottom-0.5 w-1.5 h-1.5 rounded-full bg-lime shadow-[0_0_6px_var(--lime)]"
                      aria-hidden
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex justify-between mt-2 pt-2 border-t border-ink/10">
            <button
              type="button"
              onClick={() => {
                onChange(max);
                setOpen(false);
              }}
              className="text-[11px] font-semibold text-ink border-2 border-ink rounded-full px-2.5 py-0.5 hover:bg-lime"
            >
              今天
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[11px] text-ink/50 hover:text-ink"
            >
              关闭
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function HorizonProgress({ points }: { points: CheckpointPoint[] }) {
  if (points.length === 0) {
    return <span className="text-ink/40">无检查点</span>;
  }
  const ordered = sortByHorizon(points);
  return (
    <div className="flex flex-wrap gap-0.5">
      {ordered.map((p) => {
        const label = HZ_LABEL[p.horizon] || p.horizon;
        const pred = dirLabel(p.predDirection);
        const title =
          p.checkedAt == null
            ? `${label} · 预测${pred} · 待回查`
            : `${label} · 预测${pred} · ${p.priceChangePct != null ? `${p.priceChangePct > 0 ? "+" : ""}${p.priceChangePct}%` : "—"} · ${
                p.correct ? "正确" : "偏差"
              }`;
        const chip = `${label}${pred !== "—" ? pred : ""}`;
        if (p.checkedAt == null) {
          return (
            <span
              key={p.horizon}
              title={title}
              className="text-[9px] px-1 py-0.5 rounded border border-ink/15 text-ink/35"
            >
              {chip}
            </span>
          );
        }
        if (p.correct) {
          return (
            <span
              key={p.horizon}
              title={title}
              className="text-[9px] px-1 py-0.5 rounded border border-green-600/40 text-green-700 bg-green-50"
            >
              {chip}
            </span>
          );
        }
        return (
          <span
            key={p.horizon}
            title={title}
            className="text-[9px] px-1 py-0.5 rounded border border-red-500/40 text-red-600 bg-red-50"
          >
            {chip}
          </span>
        );
      })}
    </div>
  );
}

function HorizonBoard({ title, cp }: { title: string; cp: CheckpointStats | null }) {
  if (!cp || cp.horizons.length === 0) return null;
  return (
    <div className="bg-white border-2 border-ink rounded-2xl p-4 shadow-[3px_3px_0_var(--ink)]">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <span className="text-[11px] text-ink/40">
          已验证 {cp.totalChecked} · 待验证 {cp.totalPending}
        </span>
      </div>
      <div className="space-y-1.5">
        {cp.horizons.map((h) => (
          <div key={h.horizon} className="flex items-center gap-2">
            <span className="text-[11px] text-ink/60 w-10 shrink-0">{HZ_LABEL[h.horizon] || h.horizon}</span>
            <div className="flex-1 h-2.5 bg-ink/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-lime rounded-full transition-all duration-700"
                style={{ width: `${h.checked > 0 ? h.accuracy : 0}%` }}
              />
            </div>
            <span className="text-[11px] text-ink/60 tabular-nums w-16 text-right shrink-0">
              {h.checked > 0 ? `${h.accuracy}%` : "—"} ({h.checked})
            </span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 mt-3">
        <div className="text-center border border-ink/15 rounded-xl py-2">
          <div className="font-display text-xl text-ink">{cp.weightedA}%</div>
          <div className="text-[10px] text-ink/50">加权A · 长周期为重</div>
        </div>
        <div className="text-center border border-ink/15 rounded-xl py-2">
          <div className="font-display text-xl text-ink">{cp.weightedB}%</div>
          <div className="text-[10px] text-ink/50">加权B · 短周期为重</div>
        </div>
      </div>
    </div>
  );
}

function Sparkline({ points, category }: { points: CheckpointPoint[]; category?: string | null }) {
  const ordered = filterPointsForCategory(points, category);
  const verified = verifiedPoints(ordered.filter((p) => p.checkedAt != null && p.priceChangePct != null));
  const fullRange = sparkSpanLabel(points, category);
  const verifiedThrough = verifiedThroughLabel(points, category);
  const maxMs = maxHorizonMs(category);

  if (ordered.length === 0) {
    return <span className="text-[10px] text-ink/40">—</span>;
  }

  if (verified.length === 0) {
    const next = ordered.find((p) => p.checkedAt == null);
    const label = next ? HZ_LABEL[next.horizon] || next.horizon : "";
    return (
      <span className="text-[10px] text-ink/40 leading-tight">
        {fullRange && <span className="block">{fullRange}</span>}
        {label && <span className="block">待满{label}</span>}
      </span>
    );
  }

  const w = 120;
  const h = 22;
  const xAt = (horizon: string) => {
    const ms = HORIZON_MS[horizon as Horizon] ?? 0;
    return (ms / maxMs) * w;
  };

  const verifiedVals = verified.map((p) => p.priceChangePct as number);
  const min = Math.min(...verifiedVals, 0);
  const max = Math.max(...verifiedVals, 0);
  const range = max - min || 1;
  const y = (v: number) => h - ((v - min) / range) * h;
  const zeroY = y(0);

  const pathParts: string[] = [`M0,${zeroY.toFixed(1)}`];
  verified.forEach((p) => {
    const x = xAt(p.horizon);
    const py = y(p.priceChangePct as number);
    pathParts.push(`L${x.toFixed(1)},${py.toFixed(1)}`);
  });

  const lastVerified = verified[verified.length - 1];
  const lastPct = lastVerified.priceChangePct as number;
  const stroke = lastPct <= -20 ? "#dc2626" : lastPct >= 20 ? "#16a34a" : "#78716c";

  const tip = [
    "分析时: 0%",
    ...ordered.map((p) => {
      const label = HZ_LABEL[p.horizon] || p.horizon;
      if (p.checkedAt != null && p.priceChangePct != null) {
        const pct = p.priceChangePct as number;
        return `满${label}: ${pct > 0 ? "+" : ""}${pct}%`;
      }
      return `满${label}: 待回查`;
    }),
  ].join(" · ");

  return (
    <div className="leading-tight min-w-[120px]" title={tip}>
      <svg width={w} height={h} className="overflow-visible block">
        <line
          x1={0}
          y1={zeroY}
          x2={w}
          y2={zeroY}
          stroke="rgba(18,18,15,0.2)"
          strokeWidth={0.5}
          strokeDasharray="2 2"
        />
        {verified.length >= 1 && (
          <path
            d={pathParts.join(" ")}
            fill="none"
            stroke={stroke}
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        <circle cx={0} cy={zeroY} r={1.5} fill={stroke} />
        {ordered.map((p) => {
          const x = xAt(p.horizon);
          const isVerified = p.checkedAt != null && p.priceChangePct != null;
          if (isVerified) {
            const py = y(p.priceChangePct as number);
            return <circle key={p.horizon} cx={x} cy={py} r={2} fill={stroke} />;
          }
          return (
            <circle
              key={p.horizon}
              cx={x}
              cy={zeroY}
              r={1.5}
              fill="none"
              stroke="rgba(18,18,15,0.25)"
              strokeWidth={1}
            />
          );
        })}
      </svg>
      {fullRange && <span className="text-[9px] text-ink/40 block">{fullRange}</span>}
      {verifiedThrough && <span className="text-[9px] text-ink/35 block">{verifiedThrough}</span>}
    </div>
  );
}
