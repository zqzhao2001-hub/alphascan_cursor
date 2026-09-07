"use client";

import { useParams } from "next/navigation";
import { useState, useEffect } from "react";

interface CexReport {
  symbol: string;
  name: string;
  isBStock: boolean;
  tags: string[];
  price: number | null;
  volume24hUsd: number | null;
  priceChangePct24h: number | null;
  circulatingSupply: number | null;
  totalSupply: number | null;
  marketCap: number | null;
  fdv: number | null;
  cmcRank: number | null;
  exchange: string | null;
  underlyingSharesOutstanding: number | null;
  listedAt: number | null;
  isNewListing: boolean;
  cmcMissing: boolean;
  stockToken: {
    isStockToken: boolean;
    issuer: string | null;
    isVerifiedIssuer: boolean;
    underlyingTicker: string | null;
    underlyingName: string | null;
    tokenType: "single" | "etf" | "leveraged" | null;
    warnings: string[];
    anchor: AnchorCheck | null;
    signals: StockSignals | null;
    underlyingLongName: string | null;
    underlyingExchange: string | null;
    fundamentals: StockFundamentals | null;
    earnings: EarningsInfo | null;
  } | null;
}

interface CorporateAction {
  type: "dividend" | "split";
  date: string;
  detail: string;
  daysFromNow: number;
}

interface StockFundamentals {
  industry: string | null;
  beta: number | null;
  marketCapMillion: number | null;
  recentActions: CorporateAction[];
}

interface EarningsInfo {
  nextDate: string | null;
  daysUntil: number | null;
  hour: string | null;
  epsEstimate: number | null;
  isNear: boolean;
}

interface AnchorCheck {
  onChainPrice: number;
  realStockPrice: number | null;
  deviationPct: number | null;
  status: "anchored" | "minor_deviation" | "major_deviation" | "off_hours_drift" | "no_data";
  session: "regular" | "pre" | "post" | "closed";
  impliedGapPct: number | null;
  liquidityTier: "star" | "normal" | "niche" | null;
  deviationLabel: string;
}

interface StockSignals {
  position52w: number | null;
  distanceToHighPct: number | null;
  distanceToLowPct: number | null;
  gapExpectation: { direction: "up" | "down" | "flat"; pct: number } | null;
  sentiment: "bullish" | "bearish" | "neutral";
  dayChangePct: number | null;
  penetrationPct: number | null;
  penetrationTier: "deep" | "normal" | "niche" | null;
}

interface StockDimension {
  key: string;
  title: string;
  value: string;
  detail: string;
  impact?: string;
  sentiment: "positive" | "negative" | "neutral";
}

interface StockInterpretResult {
  verdict: string;
  dimensions: StockDimension[];
}

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined || n === 0) return "N/A";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || n === 0) return "N/A";
  return n.toLocaleString();
}

export default function CexReportPage() {
  const params = useParams();
  const symbol = (params.symbol as string) || "";
  const [report, setReport] = useState<CexReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [interpretation, setInterpretation] = useState<StockInterpretResult | null>(null);
  const [interpreting, setInterpreting] = useState(false);

  useEffect(() => {
    if (!symbol) return;
    fetch(`/api/analyze-cex?symbol=${encodeURIComponent(symbol)}`)
      .then((r) => {
        if (!r.ok) throw new Error("not found");
        return r.json();
      })
      .then((data) => {
        setReport(data);
        fetchInterpretation(data);
      })
      .catch(() => setError("未找到该代币，请检查 symbol 是否正确"))
      .finally(() => setLoading(false));
  }, [symbol]);

  async function fetchInterpretation(data: CexReport) {
    setInterpreting(true);
    try {
      // Stock tokens get a dedicated dimension-based interpretation
      const type = data.stockToken?.isStockToken ? "stock" : "cex";
      const res = await fetch("/api/interpret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, report: data }),
      });
      if (!res.ok) throw new Error("interpret failed");
      const json = await res.json();
      if (json.dimensions) {
        setInterpretation(json as StockInterpretResult);
      } else if (json.sections) {
        // CEX (non-stock) fallback: adapt sections into dimension shape
        setInterpretation({
          verdict: "",
          dimensions: json.sections.map((s: { title: string; content: string; sentiment: StockDimension["sentiment"] }) => ({
            key: s.title,
            title: s.title,
            value: "",
            detail: s.content,
            impact: undefined,
            sentiment: s.sentiment,
          })),
        });
      }
    } catch {
      // Graceful degradation: no interpretation shown
    } finally {
      setInterpreting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <p className="text-ink/60 animate-pulse">加载中...</p>
      </div>
    );
  }
  if (error || !report) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <p className="text-red-600">{error || "未知错误"}</p>
      </div>
    );
  }

  const st = report.stockToken;
  const anchor = st?.anchor;
  const signals = st?.signals;

  const anchorColor: Record<string, string> = {
    anchored: "text-green-600",
    minor_deviation: "text-amber-600",
    major_deviation: "text-red-600",
    off_hours_drift: "text-blue-600",
    no_data: "text-ink/50",
  };

  const sessionBadge: Record<string, { label: string; dot: string }> = {
    regular: { label: "美股盘中", dot: "bg-green-500" },
    pre: { label: "美股盘前", dot: "bg-amber-400" },
    post: { label: "美股盘后", dot: "bg-amber-400" },
    closed: { label: "美股休市", dot: "bg-ink/30" },
  };

  return (
    <div className="min-h-screen bg-white text-ink">
      <div className="max-w-2xl mx-auto px-4 py-8 space-y-6">
        {/* Header */}
        <div>
          <div className="flex items-center gap-3 mb-2">
            <h1 className="text-2xl font-bold">{report.symbol}</h1>
            <span className="text-sm text-ink/60">{report.name}</span>
            {report.isBStock && (
              <span className="text-xs bg-blue-100/70 text-blue-600 px-2 py-0.5 rounded-full">bStocks</span>
            )}
            {report.cmcRank && (
              <span className="text-xs bg-cream text-ink/80 px-2 py-0.5 rounded-full">CMC #{report.cmcRank}</span>
            )}
          </div>
          <p className="text-xs text-ink/50">
            交易所: {report.exchange} | CEX 托管代币，无链上流通
            {report.listedAt && ` | 上线于 ${new Date(report.listedAt).toLocaleDateString("zh-CN")}`}
          </p>
        </div>

        {/* New listing notice */}
        {report.isNewListing && report.cmcMissing && (
          <div className="bg-amber-50/40 border border-amber-300/60 rounded-lg p-3 text-xs text-amber-600">
            该代币上线不足 30 天，CoinMarketCap 尚未收录，市值 / 流通量等数据暂缺，属正常现象，非数据异常。
          </div>
        )}
        {report.isNewListing && !report.cmcMissing && (
          <div className="bg-blue-50/30 border border-blue-300/40 rounded-lg p-3 text-xs text-blue-600">
            新上线代币（不足 30 天），历史数据有限，价格波动可能较大。
          </div>
        )}

        {/* Price Stats */}
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <StatCard label="价格" value={report.price ? `$${report.price.toFixed(4)}` : "N/A"} />
          <StatCard
            label="24h 涨跌"
            value={report.priceChangePct24h !== null ? `${report.priceChangePct24h > 0 ? "+" : ""}${report.priceChangePct24h.toFixed(2)}%` : "N/A"}
            color={report.priceChangePct24h && report.priceChangePct24h > 0 ? "text-green-600" : report.priceChangePct24h && report.priceChangePct24h < 0 ? "text-red-600" : undefined}
          />
          <StatCard label="24h 交易量" value={fmt(report.volume24hUsd)} />
          <StatCard label="市值" value={fmt(report.marketCap)} />
          <StatCard label="FDV" value={fmt(report.fdv)} />
          <StatCard label="流通量" value={fmtNum(report.circulatingSupply)} />
          <StatCard label="总供应量" value={fmtNum(report.totalSupply)} />
        </div>

        {/* Stock Token Panel */}
        {st && (
          <div className="bg-blue-50/40 border border-blue-300/60 rounded-lg p-4 space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs bg-blue-100/70 text-blue-700 px-2 py-0.5 rounded-full">股票代币化</span>
              {st.isVerifiedIssuer && <span className="text-xs bg-green-100/70 text-green-600 px-2 py-0.5 rounded-full">已验证发行商</span>}
              {anchor?.session && (
                <span className="text-xs bg-cream text-ink/80 px-2 py-0.5 rounded-full inline-flex items-center gap-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full ${sessionBadge[anchor.session].dot}`} />
                  {sessionBadge[anchor.session].label}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
              <div><span className="text-ink/50">发行商：</span><span className="text-ink/80">{st.issuer || "未知"}</span></div>
              <div><span className="text-ink/50">标的：</span><span className="text-ink/80">{st.underlyingLongName || st.underlyingName || "未识别"} {st.underlyingTicker ? `($${st.underlyingTicker})` : ""}</span></div>
              <div><span className="text-ink/50">类型：</span><span className="text-ink/80">{st.tokenType === "leveraged" ? "杠杆" : st.tokenType === "etf" ? "ETF" : "单一股票"}</span></div>
              <div>
                <span className="text-ink/50">锚定：</span>
                <span className={anchorColor[anchor?.status || "no_data"]}>
                  {anchor?.status === "no_data" ? "无股价数据" : anchor?.deviationLabel?.split("，")[0] || "—"}
                </span>
              </div>
              {st.fundamentals?.industry && (
                <div><span className="text-ink/50">行业：</span><span className="text-ink/80">{st.fundamentals.industry}</span></div>
              )}
              {st.fundamentals?.beta != null && (
                <div>
                  <span className="text-ink/50">Beta：</span>
                  <span className={st.fundamentals.beta > 1.3 ? "text-orange-600" : st.fundamentals.beta < 0.8 ? "text-blue-600" : "text-ink/80"}>
                    {st.fundamentals.beta.toFixed(2)}{st.fundamentals.beta > 1.3 ? "（高波动）" : st.fundamentals.beta < 0.8 ? "（防御）" : ""}
                  </span>
                </div>
              )}
            </div>

            {anchor?.realStockPrice != null && (
              <p className="text-[11px] text-ink/50">
                真实股价 ${anchor.realStockPrice.toFixed(2)} | 代币价 ${anchor.onChainPrice.toFixed(2)}
                {anchor.deviationPct != null && `（偏差 ${anchor.deviationPct > 0 ? "+" : ""}${anchor.deviationPct}%）`}
              </p>
            )}

            {/* Off-hours gap expectation card */}
            {signals?.gapExpectation && anchor?.session !== "regular" && (
              <div className="bg-blue-100/30 border border-blue-300/40 rounded p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-ink/60">休市跳空预期</span>
                  <span className={`text-sm font-semibold ${signals.gapExpectation.direction === "up" ? "text-green-600" : signals.gapExpectation.direction === "down" ? "text-red-600" : "text-ink/80"}`}>
                    {signals.gapExpectation.direction === "flat" ? "预期平开" : `预期${signals.gapExpectation.direction === "up" ? "高开" : "低开"} ${signals.gapExpectation.pct > 0 ? "+" : ""}${signals.gapExpectation.pct}%`}
                  </span>
                </div>
                <p className="text-[10px] text-ink/50 mt-1">美股休市中，代币价格反映市场对下次开盘的预期，非脱锚</p>
              </div>
            )}

            {/* Earnings countdown */}
            {st.earnings?.nextDate && st.earnings.daysUntil != null && st.earnings.daysUntil >= 0 && (
              <div className={`rounded p-2.5 border ${st.earnings.isNear ? "bg-orange-50/40 border-orange-300/60" : "bg-white/40 border-ink/10/50"}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-ink/60">下次财报</span>
                  <span className={`text-sm font-semibold ${st.earnings.isNear ? "text-orange-600" : "text-ink/80"}`}>
                    {st.earnings.daysUntil === 0 ? "今日" : `${st.earnings.daysUntil} 天后`}
                    <span className="text-[10px] text-ink/50 ml-1">
                      {st.earnings.nextDate} {st.earnings.hour === "amc" ? "盘后" : st.earnings.hour === "bmo" ? "盘前" : ""}
                    </span>
                  </span>
                </div>
                {st.earnings.isNear && (
                  <p className="text-[10px] text-orange-600/80 mt-1">临近财报，波动率将放大，休市跳空风险最高</p>
                )}
              </div>
            )}

            {/* Corporate actions */}
            {st.fundamentals?.recentActions && st.fundamentals.recentActions.length > 0 && (
              <div className="bg-white/40 border border-ink/10/50 rounded p-2.5 space-y-1">
                <span className="text-xs text-ink/60">近期公司行为</span>
                {st.fundamentals.recentActions.slice(0, 3).map((a, i) => (
                  <p key={i} className="text-[11px] text-ink/50">
                    {a.detail} · {a.daysFromNow >= 0 ? `${a.daysFromNow} 天后` : `${Math.abs(a.daysFromNow)} 天前`}
                    <span className="text-ink/40 ml-1">（{a.type === "split" ? "拆股价格按比例调整" : "除息价格下调"}，非脱锚）</span>
                  </p>
                ))}
              </div>
            )}

            {/* 52-week position bar */}
            {signals?.position52w != null && (
              <div>
                <div className="flex items-center justify-between text-[11px] text-ink/50 mb-1">
                  <span>52周区间位置</span>
                  <span className="text-ink/60">{signals.position52w}%</span>
                </div>
                <div className="relative h-1.5 bg-cream rounded-full">
                  <div
                    className="absolute top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-blue-500 shadow"
                    style={{ left: `calc(${signals.position52w}% - 4px)` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] text-ink/40 mt-0.5">
                  <span>低 {signals.distanceToLowPct != null ? `+${signals.distanceToLowPct}%` : ""}</span>
                  <span>高 {signals.distanceToHighPct != null ? `-${signals.distanceToHighPct}%` : ""}</span>
                </div>
              </div>
            )}

            {report.underlyingSharesOutstanding != null && (
              <div className="border-t border-blue-300/50 pt-2 text-xs">
                <span className="text-ink/50">标的股票流通股数：</span>
                <span className="text-ink/80">{report.underlyingSharesOutstanding.toLocaleString()} 股</span>
                <p className="text-[10px] text-ink/40 mt-0.5">
                  指真实股票（{st.underlyingTicker || "标的"}）在股市的流通股数量，与代币流通量（{fmtNum(report.circulatingSupply)} 枚）是两个不同概念
                </p>
                {signals?.penetrationPct != null && (
                  <p className="text-[10px] text-ink/40 mt-1">
                    代币化渗透率 {signals.penetrationPct}%
                    <span className={`ml-1 ${signals.penetrationTier === "niche" ? "text-amber-600" : signals.penetrationTier === "deep" ? "text-green-600" : "text-ink/50"}`}>
                      （{signals.penetrationTier === "deep" ? "代币化程度高，流动性好" : signals.penetrationTier === "niche" ? "长尾小众，订单簿薄、偏差容忍度高" : "常规"}）
                    </span>
                  </p>
                )}
              </div>
            )}

            {st.warnings.length > 0 && (
              <div className="text-xs text-amber-600 space-y-0.5">
                {st.warnings.map((w, i) => <p key={i}>⚠ {w}</p>)}
              </div>
            )}
          </div>
        )}

        {/* AI Interpretation */}
        <div className="bg-white/50 border border-ink/10 rounded-lg p-4">
          <h2 className="text-sm font-semibold text-ink mb-3">AI 解读</h2>
          {interpreting && (
            <p className="text-xs text-ink/50 animate-pulse">正在生成解读...</p>
          )}
          {interpretation && (
            <div className="space-y-3">
              {interpretation.verdict && (
                <p className="text-sm font-medium text-ink border-l-2 border-blue-400 pl-3">
                  {interpretation.verdict}
                </p>
              )}
              {interpretation.dimensions.map((dim, i) => (
                <div key={i} className="flex gap-2.5">
                  <span className={`mt-1.5 shrink-0 w-2 h-2 rounded-full ${dim.sentiment === "positive" ? "bg-green-500" : dim.sentiment === "negative" ? "bg-red-500" : "bg-ink/20"}`} />
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-xs font-medium text-ink/80">{dim.title}</span>
                      {dim.value && <span className="text-xs text-blue-600">{dim.value}</span>}
                    </div>
                    <p className="text-xs text-ink/60 leading-relaxed mt-0.5">{dim.detail}</p>
                    {dim.impact && (
                      <p className="text-[11px] text-ink/50 leading-relaxed mt-1 pl-2 border-l border-ink/15/60">
                        <span className="text-ink/40">意味着 · </span>{dim.impact}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {!interpreting && !interpretation && (
            <p className="text-xs text-ink/40">解读服务暂时不可用</p>
          )}
        </div>

        {/* Info Notice */}
        <div className="bg-white/30 border border-ink/10/60 rounded-lg p-4 text-xs text-ink/60 space-y-1">
          <p className="font-medium text-ink/80">关于此报告</p>
          <p>此代币仅在中心化交易所（{report.exchange}）交易，筹码由交易所托管，链上无流通。</p>
          <p>五维评分系统（合约安全、筹码、流动性、聪明钱、叙事）基于链上数据，<strong className="text-ink/80">不适用于此类代币</strong>。</p>
          <p>市值及流通量来源于 CoinMarketCap；股价、52周区间、交易时段及跳空预期来源于 Yahoo Finance；财报日、行业、Beta 来源于 Finnhub。</p>
          <p>美股休市时代币价格漂移属正常现象，反映市场对下次开盘的预期，非脱锚。偏差阈值已按标的流动性分级。</p>
        </div>

        {/* Tags */}
        {report.tags.length > 0 && (
          <div className="flex gap-2 flex-wrap">
            {report.tags.map((t) => (
              <span key={t} className="text-[10px] bg-cream/60 text-ink/50 px-2 py-0.5 rounded">{t}</span>
            ))}
          </div>
        )}

        {/* Back */}
        <div className="pt-4">
          <a href="/" className="text-xs text-ink/50 hover:text-ink transition-colors">&larr; 返回首页</a>
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="bg-white/60 border border-ink/10/60 rounded-lg p-3">
      <p className="text-[10px] text-ink/50 mb-1">{label}</p>
      <p className={`text-sm font-medium ${color || "text-ink"}`}>{value}</p>
    </div>
  );
}
