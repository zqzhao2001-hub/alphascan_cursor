"use client";

import { useSearchParams, useParams } from "next/navigation";
import { useEffect, useState, useRef, Suspense, Fragment } from "react";
import type { TokenReport } from "@/lib/types";
import { KlineAiPanel, KlineChartCard } from "../KlinePanels";
import { HZ_LABEL, PRED_FLAT_BAND_PCT } from "@/lib/checkpoint-horizons";
import type { HorizonPrediction } from "@/lib/horizon-predict";

interface ReportWithHorizons extends TokenReport {
  horizonPredictions?: HorizonPrediction[];
}

interface InterpretationResult {
  oneLiner: string;
  coreRisks: string[];
  historicalMatch: string;
  scenarios: { worst: string; neutral: string; best: string };
  riskManagement: string;
}

function HorizonPredPanel({ preds }: { preds: HorizonPrediction[] }) {
  if (!preds.length) return null;
  const dirColor = (d: string) =>
    d === "up" ? "text-green-700 bg-green-50 border-green-600/30" :
    d === "down" ? "text-red-700 bg-red-50 border-red-500/30" :
    "text-ink/60 bg-white border-ink/15";
  const dirText = (d: string) => (d === "up" ? "涨" : d === "down" ? "跌" : "平");
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-ink/40">分周期方向</h2>
        <span className="text-[10px] text-ink/40">
          涨≥+{PRED_FLAT_BAND_PCT}% · 跌≤-{PRED_FLAT_BAND_PCT}% · 平 |Δ|&lt;{PRED_FLAT_BAND_PCT}%
        </span>
      </div>
      <div className="grid grid-cols-5 sm:grid-cols-5 gap-1.5">
        {preds.map((p) => (
          <div
            key={p.horizon}
            title={p.rationale}
            className={`border rounded-lg px-1.5 py-2 text-center ${dirColor(p.direction)}`}
          >
            <div className="text-[10px] opacity-70">{HZ_LABEL[p.horizon] || p.horizon}</div>
            <div className="text-sm font-semibold mt-0.5">{dirText(p.direction)}</div>
            <div className="text-[9px] opacity-60 mt-0.5">{p.confidence}%</div>
          </div>
        ))}
      </div>
    </section>
  );
}

function VerdictBadge({ verdict }: { verdict: string }) {
  const colors = { red: "bg-red-600", yellow: "bg-amber-500", green: "bg-green-600" };
  const labels = { red: "高危", yellow: "需关注", green: "未发现高危" };
  const color = colors[verdict as keyof typeof colors] || "bg-ink/40";
  const label = labels[verdict as keyof typeof labels] || verdict;
  return <span className={`${color} px-3 py-1 rounded text-sm font-medium`}>{label}</span>;
}

// --- Header Overview Panel ---
function HeaderPanel({ report }: { report: TokenReport }) {
  const dex = report.rawData?.dexscreener as Record<string, unknown> | undefined;
  const goplus = report.rawData?.goplus as Record<string, unknown> | undefined;
  const cg = report.rawData?.coingecko;
  const price = dex?.priceUsd as string | undefined;
  const dexMc = dex?.marketCap as number | undefined;
  const dexFdv = dex?.fdv as number | undefined;
  const liq = (dex?.liquidity as { usd?: number })?.usd;
  const vol24 = (dex?.volume as { h24?: number })?.h24;
  const created = dex?.pairCreatedAt as number | undefined;
  const cex = goplus?.is_in_cex as { listed?: string; cex_list?: string[] } | undefined;
  const cmc = report.rawData?.cmc;
  const holderCount = goplus?.holder_count as string | undefined;
  const totalSupply = goplus?.total_supply as string | undefined;

  // Merge exchange listings from GoPlus + CMC
  const allExchanges = new Set<string>();
  if (cex?.cex_list) cex.cex_list.forEach((e) => allExchanges.add(e));
  if (cmc?.exchanges) cmc.exchanges.forEach((e) => allExchanges.add(e));
  const exchangeStr = allExchanges.size > 0 ? Array.from(allExchanges).join(", ") : "未上";

  const circulatingMc = cg?.marketCapUsd || (dexMc !== dexFdv ? dexMc : undefined);
  const fdv = cg?.fdvUsd || dexFdv;
  const age = created ? Math.floor((Date.now() - created) / (1000 * 60 * 60 * 24)) : null;
  const mcForRatio = circulatingMc || fdv;
  const priceNum = price ? parseFloat(price) : 0;
  const cmcCirculating = cmc?.circulatingSupply || null;
  const derivedCirculating = circulatingMc && priceNum > 0 ? circulatingMc / priceNum : null;
  const circulatingSupply = cmcCirculating || derivedCirculating;
  const supplyDiffPct = cmcCirculating && derivedCirculating
    ? Math.abs((cmcCirculating - derivedCirculating) / cmcCirculating * 100) : null;

  // Mint status inference
  const isMintable = (goplus?.is_mintable as string) === "1";
  const maxSupply = cmc?.maxSupply ?? null;
  const holders = parseInt((goplus?.holder_count as string) || "0");
  let mintLabel = "固定供应";
  let mintColor = "text-green-600";
  if (isMintable) {
    if (maxSupply && maxSupply > 0) { mintLabel = "有上限增发"; mintColor = "text-amber-600"; }
    else if (holders > 5000 || (cmc?.cmcRank && cmc.cmcRank < 500)) { mintLabel = "程序化排放"; mintColor = "text-amber-600"; }
    else if (holders < 500 && holders > 0) { mintLabel = "⚠ 高风险增发"; mintColor = "text-red-600"; }
    else { mintLabel = "无上限增发"; mintColor = "text-orange-500"; }
  }

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-left">
      <StatBox label="价格" value={price ? `$${parseFloat(price).toPrecision(4)}` : "-"} />
      <StatBox label="流通市值" value={circulatingMc ? formatUsd(circulatingMc) : "-"} />
      <StatBox label="链上市值 (FDV)" value={fdv ? formatUsd(fdv) : "-"} />
      <StatBox label="流通量" value={circulatingSupply ? `${formatSupply(circulatingSupply.toFixed(0))}${supplyDiffPct !== null && supplyDiffPct > 5 ? " ⚠" : ""}` : "-"} />
      <StatBox label="最大供应量" value={totalSupply ? formatSupply(totalSupply) : "-"} />
      <StatBox label="持有人数" value={holderCount && holderCount !== "0" ? parseInt(holderCount).toLocaleString() : "-"} />
      <StatBox label="流动性" value={liq ? formatUsd(liq) : "-"} />
      <StatBox label="24h 成交量" value={vol24 ? formatUsd(vol24) : "-"} />
      <StatBox label="上线天数" value={age !== null ? `${age} 天` : "-"} />
      <StatBox label="市值/流动性" value={mcForRatio && liq ? `${(mcForRatio / liq).toFixed(1)}x` : "-"} />
      <StatBox label="CEX 上架" value={exchangeStr} highlight={allExchanges.size > 0} />
      <StatBox label="增发状态" value={mintLabel} className={mintColor} />
      <div className="col-span-2 md:col-span-4">
        <StatBox label="评分" value={`${report.overallScore}/100`} />
      </div>
    </div>
  );
}

const STAT_EXPLANATIONS: Record<string, { calc: string; meaning: string }> = {
  "价格": { calc: "DEXScreener 上最大流动性池的实时报价", meaning: "你现在买入/卖出一个代币的价格" },
  "流通市值": { calc: "当前币价 × 当前真正在市场上流通的代币数量", meaning: "散户和交易者手里真正能买卖的盘子有多大。币安等交易所的排名默认用的就是流通市值" },
  "链上市值 (FDV)": { calc: "当前币价 × 智能合约里铸造出来的总代币数量", meaning: "如果所有还没解锁的币今天全部砸向市场，这个项目理论上值多少钱。FDV 远大于流通市值说明未来有大量解锁抛压" },
  "流通量": { calc: "CMC 提供精确值，同时用 流通市值÷价格 反推校验（偏差>5% 显示 ⚠）", meaning: "当前真正在市场上可以自由买卖的代币数量。流通量 / 最大供应量 = 解锁比例，比例越低说明未来抛压越大" },
  "最大供应量": { calc: "智能合约中定义的代币最大铸造总量", meaning: "这个代币理论上最多能有多少个。如果合约可增发（mintable），实际供应可能超过这个数" },
  "持有人数": { calc: "链上持有该代币余额 > 0 的独立钱包地址数", meaning: "越多说明分布越广、共识越强。极少（<100）通常意味着早期或者无人关注" },
  "流动性": { calc: "DEX 流动性池中锁定的 USD 总价值", meaning: "你买卖时可用的资金深度。流动性越大，买卖滑点越小，大额交易不容易砸盘" },
  "24h 成交量": { calc: "过去 24 小时内所有 DEX 上该代币的买卖总额", meaning: "反映市场活跃度和关注度。成交量骤降可能意味着热度退潮" },
  "上线天数": { calc: "从 DEX 交易对创建到现在的天数", meaning: "越新的代币风险越高。上线不到 7 天的币还没经过市场充分验证" },
  "市值/流动性": { calc: "流通市值 ÷ 流动性池 USD", meaning: "衡量价格虚高程度。比值越大说明实际支撑资金越少，一旦抛售跌幅会非常大。>50x 就很危险" },
  "CEX 上架": { calc: "GoPlus 检测该代币是否在中心化交易所（如 Binance、Coinbase）上架", meaning: "上了 CEX 说明经过了交易所审核，信任度更高，流动性也更好" },
  "增发状态": { calc: "综合 GoPlus is_mintable + CMC max_supply + 持有人数判断", meaning: "固定供应 = 不会增发；有上限增发 = 有 max supply 封顶（如 BTC）；程序化排放 = 大型项目按 schedule 增发（如 CRV/AERO）；高风险增发 = 可无限增发且持有人少" },
  "评分": { calc: "五维度加权（合约安全 25% + 筹码结构 25% + 流动性 20% + 聪明钱 15% + 叙事 15%）", meaning: "综合风险评估。>70 相对安全，50-70 需谨慎，<50 高危" },
};

function StatBox({ label, value, highlight, className }: { label: string; value: string; highlight?: boolean; className?: string }) {
  const [showTip, setShowTip] = useState(false);
  const explanation = STAT_EXPLANATIONS[label];
  return (
    <div
      className="bg-white border border-ink/15 rounded-lg px-3 py-2.5 relative h-full"
      onMouseEnter={() => setShowTip(true)}
      onMouseLeave={() => setShowTip(false)}
    >
      <p className="text-[11px] text-ink/50 mb-1">
        {label} {explanation && <span className="text-ink/40 cursor-help">ⓘ</span>}
      </p>
      <p className={`text-sm font-semibold truncate tabular-nums ${highlight ? "text-green-600" : "text-ink"} ${className || ""}`}>
        {value}
      </p>
      {showTip && explanation && (
        <div className="absolute z-50 left-0 top-full mt-1 w-64 bg-cream border border-ink/15 rounded-lg p-3 shadow-lg text-left">
          <p className="text-[11px] text-ink/60 mb-1">怎么算的：<span className="text-ink/80">{explanation.calc}</span></p>
          <p className="text-[11px] text-ink/60">代表什么：<span className="text-ink/80">{explanation.meaning}</span></p>
        </div>
      )}
    </div>
  );
}

function formatUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function formatSupply(s: string): string {
  const n = parseFloat(s);
  if (isNaN(n)) return s;
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString();
}
// --- Explanations + DimensionCard ---
const EXPLANATIONS: Record<string, string> = {
  "持有人数仅": "持有人极少意味着卖出时可能没人接盘",
  "持有人数": "链上持有该代币的独立钱包数",
  "Top10 持仓": "前10大地址的持币占比，越高越容易被砸盘",
  "市值/流动性比": "市值与实际资金池的比值，越高说明价格越虚",
  "LP 锁定": "流动性池已锁定，项目方无法随意撤走资金池",
  "LP 未锁定": "流动性池未锁定，项目方可能随时撤走资金池",
  "Mint": "代币可增发，持仓价值可能被稀释",
  "Freeze": "代币创建者有权冻结账户",
  "蜜罐": "买入后可能无法卖出",
  "内幕地址": "被标记为内部人员的钱包在交易",
  "Dev 钱包": "开发者钱包正在操作代币",
  "狙击手": "使用机器人抢跑买入的地址",
  "聪明钱看涨": "历史高胜率地址正在买入并盈利",
  "热度退潮": "近期买入频率在下降",
  "未识别到明确叙事": "无法归类到热门概念",
  "极端虚高": "价格相对实际资金严重偏离",
  "Birdeye 未获取": "该代币暂无 Top Traders 数据",
  "Birdeye API 未配置": "未配置 Birdeye API key",
  "RugCheck 无法": "RugCheck 无法分析此代币",
  "均无法获取": "多个数据源均无法获取该代币数据",
};

function getExplanation(detail: string): string | null {
  for (const [key, explanation] of Object.entries(EXPLANATIONS)) {
    if (detail.includes(key)) return explanation;
  }
  return null;
}

function DimensionCard({ name, score, verdict, details }: { name: string; score: number; verdict: string; details: string[] }) {
  const accent =
    verdict === "red" ? "bg-red-500" : verdict === "yellow" ? "bg-amber-400" : "bg-green-500";
  const bar =
    verdict === "red" ? "bg-red-400/80" : verdict === "yellow" ? "bg-amber-400/80" : "bg-green-500/80";
  return (
    <div className="bg-white border border-ink/15 rounded-lg p-4 relative overflow-hidden">
      <span className={`absolute left-0 top-0 bottom-0 w-1 ${accent}`} aria-hidden />
      <div className="flex items-baseline justify-between gap-4 pl-2 mb-2">
        <span className="text-sm font-semibold text-ink">{name}</span>
        <span className="text-sm font-semibold tabular-nums text-ink shrink-0">{score}<span className="text-ink/40 font-medium">/100</span></span>
      </div>
      <div className="h-1 rounded-full bg-ink/10 mb-3 ml-2 overflow-hidden">
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
      </div>
      <ul className="text-xs text-ink/70 space-y-1.5 pl-2">
        {details.map((d, i) => {
          const explanation = getExplanation(d);
          return (
            <li key={i}>
              <div className="text-ink/80">• {d}</div>
              {explanation && <div className="text-ink/40 ml-3 text-[11px] mt-0.5">→ {explanation}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
// --- Deep Data Expandable Section (Layer 2) ---
function DeepDataSection({ report }: { report: TokenReport }) {
  const [open, setOpen] = useState(false);
  const dex = report.rawData?.dexscreener as Record<string, unknown> | undefined;
  const goplus = report.rawData?.goplus as Record<string, unknown> | undefined;
  const holders = (goplus?.holders || []) as Array<{ address: string; percent: string; is_contract: number; tag: string }>;
  const lpHolders = (goplus?.lp_holders || []) as Array<{ address: string; percent: string; is_locked: number }>;
  const txns = dex?.txns as { m5?: { buys: number; sells: number }; h1?: { buys: number; sells: number }; h6?: { buys: number; sells: number }; h24?: { buys: number; sells: number } } | undefined;
  const volume = dex?.volume as { m5?: number; h1?: number; h6?: number; h24?: number } | undefined;
  const priceChange = dex?.priceChange as { m5?: number; h1?: number; h6?: number; h24?: number } | undefined;

  if (!goplus && !dex) return null;

  return (
    <div className="bg-white border border-ink/15 rounded-lg overflow-hidden">
      <button onClick={() => setOpen(!open)} className="w-full flex justify-between items-center px-4 py-3 text-sm font-semibold hover:bg-cream/60">
        <span>深度数据</span>
        <span className="text-ink/40 text-xs font-medium">{open ? "收起" : "展开"}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-4">
          {/* Multi-timeframe trading */}
          {txns && (
            <div>
              <p className="text-xs text-ink/50 mb-2">分时段交易数据</p>
              <div className="grid grid-cols-4 gap-1 text-xs text-center">
                <div className="text-ink/50">时段</div>
                <div className="text-ink/50">买入</div>
                <div className="text-ink/50">卖出</div>
                <div className="text-ink/50">成交量</div>
                {(["m5", "h1", "h6", "h24"] as const).map((t) => (
                  <Fragment key={t}>
                    <div className="text-ink/60">{t}</div>
                    <div className="text-green-600">{txns[t]?.buys || 0}</div>
                    <div className="text-red-600">{txns[t]?.sells || 0}</div>
                    <div className="text-ink/80">{volume?.[t] ? formatUsd(volume[t]!) : "-"}</div>
                  </Fragment>
                ))}
              </div>
            </div>
          )}

          {/* Price changes */}
          {priceChange && (
            <div>
              <p className="text-xs text-ink/50 mb-2">各时段价格变化</p>
              <div className="flex gap-3 text-xs">
                {(["m5", "h1", "h6", "h24"] as const).map((t) => {
                  const v = priceChange[t];
                  if (v === undefined) return null;
                  return (
                    <span key={t} className={v >= 0 ? "text-green-600" : "text-red-600"}>
                      {t}: {v > 0 ? "+" : ""}{v}%
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* Top 10 holders */}
          {holders.length > 0 && (
            <div>
              <p className="text-xs text-ink/50 mb-2">Top 10 持仓地址</p>
              <div className="space-y-1">
                {holders.map((h, i) => (
                  <div key={i} className="flex text-xs gap-2">
                    <span className="text-ink/50 w-4">{i + 1}</span>
                    <span className="text-ink/60 font-mono truncate flex-1">{h.address.slice(0, 6)}...{h.address.slice(-4)}</span>
                    <span className={`w-16 text-right ${parseFloat(h.percent) > 0.1 ? "text-red-600" : "text-ink/80"}`}>{(parseFloat(h.percent) * 100).toFixed(2)}%</span>
                    <span className="text-ink/40 w-12 text-right">{h.is_contract ? "合约" : ""}{h.tag || ""}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* LP holders */}
          {lpHolders.length > 0 && (
            <div>
              <p className="text-xs text-ink/50 mb-2">LP 持仓明细</p>
              <div className="space-y-1">
                {lpHolders.map((lp, i) => (
                  <div key={i} className="flex text-xs gap-2">
                    <span className="text-ink/60 font-mono truncate flex-1">{lp.address.slice(0, 6)}...{lp.address.slice(-4)}</span>
                    <span className="text-ink/80 w-16 text-right">{(parseFloat(lp.percent) * 100).toFixed(2)}%</span>
                    <span className={`w-12 text-right ${lp.is_locked ? "text-green-600" : "text-amber-600"}`}>{lp.is_locked ? "已锁" : "未锁"}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// --- AI Interpretation Cards ---
function InterpretCards({ interp }: { interp: InterpretationResult | null }) {
  if (!interp) return <div className="text-ink/50 text-sm py-4">AI 解读生成中...</div>;
  return (
    <div className="space-y-3">
      <div className="bg-white rounded-lg p-4 border border-ink/15">
        <p className="text-xs text-ink/50 mb-1">一句话判决</p>
        <p className="text-lg font-semibold tracking-tight">{interp.oneLiner}</p>
      </div>
      <div className="bg-white rounded-lg p-4 border border-ink/15">
        <p className="text-xs text-ink/50 mb-2">核心风险点</p>
        <ul className="space-y-1.5">
          {interp.coreRisks.map((r, i) => (
            <li key={i} className="text-sm flex gap-2"><span className="text-red-600 shrink-0">!</span> {r}</li>
          ))}
        </ul>
      </div>
      <div className="bg-white rounded-lg p-4 border border-ink/15">
        <p className="text-xs text-ink/50 mb-1">历史模式匹配</p>
        <p className="text-sm text-ink/70 leading-relaxed">{interp.historicalMatch}</p>
      </div>
      <div className="bg-white rounded-lg p-4 border border-ink/15">
        <p className="text-xs text-ink/50 mb-2">情景推演</p>
        <div className="space-y-1.5 text-sm leading-relaxed">
          <p><span className="text-red-600 font-medium">最坏：</span>{interp.scenarios.worst}</p>
          <p><span className="text-amber-600 font-medium">中性：</span>{interp.scenarios.neutral}</p>
          <p><span className="text-green-600 font-medium">最好：</span>{interp.scenarios.best}</p>
        </div>
      </div>
      <div className="bg-white rounded-lg p-4 border border-ink/15">
        <p className="text-xs text-ink/50 mb-1">风险管理</p>
        <p className="text-sm text-ink/70 leading-relaxed">{interp.riskManagement}</p>
      </div>
    </div>
  );
}
// --- Chat Section ---
function ChatSection({ report }: { report: TokenReport }) {
  const [messages, setMessages] = useState<Array<{ role: string; content: string }>>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    const question = inputRef.current?.value?.trim() || input.trim();
    if (!question || loading) return;
    if (messages.length >= 10) return;
    const newMessages = [...messages, { role: "user", content: question }];
    setMessages(newMessages);
    setInput("");
    if (inputRef.current) inputRef.current.value = "";
    setLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ report, messages: newMessages, question }),
      });
      const text = await res.text();
      setMessages([...newMessages, { role: "assistant", content: text }]);
    } catch {
      setMessages([...newMessages, { role: "assistant", content: "回答生成失败，请重试。" }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="bg-white border border-ink/15 rounded-lg p-4">
      <p className="text-xs text-ink/50 mb-3">追问 AI（基于当前报告上下文）</p>
      {messages.length > 0 && (
        <div className="space-y-2 mb-3 max-h-60 overflow-y-auto">
          {messages.map((m, i) => (
            <div key={i} className={`text-sm ${m.role === "user" ? "text-blue-600" : "text-ink/80"}`}>
              <span className="text-xs text-ink/50">{m.role === "user" ? "你：" : "AI："}</span>
              <span className="whitespace-pre-wrap">{m.content}</span>
            </div>
          ))}
        </div>
      )}
      <form onSubmit={handleAsk} className="flex gap-2">
        <input ref={inputRef} type="text" value={input} onChange={(e) => setInput(e.target.value)}
          placeholder={messages.length >= 10 ? "已达追问上限" : "例如：Dev 钱包有没有在出货？"}
          disabled={messages.length >= 10}
          className="flex-1 bg-white border border-ink/15 rounded px-3 py-2 text-sm focus:outline-none focus:border-ink/30 disabled:opacity-40" />
        <button type="submit" disabled={loading || messages.length >= 10}
          className="bg-white text-black px-3 py-2 rounded text-sm font-medium disabled:opacity-40">
          {loading ? "..." : "问"}
        </button>
      </form>
    </div>
  );
}
// --- Main Report Content ---
function ReportContent() {
  const { address: rawAddress } = useParams();
  const params = useSearchParams();
  const address = (typeof rawAddress === "string" ? rawAddress : rawAddress?.[0]) || "";
  const chain = params.get("chain") || "solana";
  const [report, setReport] = useState<ReportWithHorizons | null>(null);
  const [interp, setInterp] = useState<InterpretationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!address) return;
    setLoading(true);
    fetch(`/api/analyze?address=${encodeURIComponent(address)}&chain=${chain}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) { setError(data.error); return; }
        setReport(data);
        fetchInterpretation(data);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [address, chain]);

  async function fetchInterpretation(rpt: TokenReport) {
    try {
      const res = await fetch("/api/interpret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ report: rpt }),
      });
      setInterp(await res.json() as InterpretationResult);
    } catch {
      setInterp({ oneLiner: "解读生成失败", coreRisks: ["请参考规则引擎评分"], historicalMatch: "无法生成", scenarios: { worst: "-", neutral: "-", best: "-" }, riskManagement: "请自行评估" });
    }
  }

  if (!address) return <p className="max-w-3xl mx-auto px-5 md:px-8 py-20 text-ink/60">缺少地址参数</p>;
  if (loading) return <div className="max-w-3xl mx-auto px-5 md:px-8 text-center py-20 text-ink/60">分析中...</div>;
  if (error) return <p className="max-w-3xl mx-auto px-5 md:px-8 py-20 text-red-600">{error}</p>;
  if (!report) return <p className="max-w-3xl mx-auto px-5 md:px-8 py-20 text-ink/60">无数据</p>;

  return (
    <div className="max-w-[1400px] mx-auto px-5 md:px-8 py-8 md:py-10 space-y-8">
      {/* Token header — full width, above the split */}
      <div>
        <div className="flex items-center gap-3 mb-2 flex-wrap">
          <VerdictBadge verdict={report.overallVerdict} />
          <span className="text-xl font-display font-semibold tracking-tight">{report.symbol}</span>
          <span className="text-ink/55 text-sm">{report.name}</span>
        </div>
        <p className="text-xs text-ink/40 break-all font-mono">{report.address}</p>
      </div>

      {/* Left report from 市场概览 / right K-line — tops aligned */}
      <div className="grid lg:grid-cols-12 gap-5 md:gap-6 items-start">
        <div className="lg:col-span-5 space-y-8 min-w-0 order-2 lg:order-1">
          {/* Overview Panel */}
          <section className="space-y-3">
            <h2 className="text-xs font-medium uppercase tracking-wide text-ink/40">市场概览</h2>
            <HeaderPanel report={report} />
          </section>

          {report.horizonPredictions && report.horizonPredictions.length > 0 && (
            <HorizonPredPanel preds={report.horizonPredictions} />
          )}

          {/* Stock Token Info (addon) */}
          {report.stockToken?.isStockToken && <StockTokenPanel stock={report.stockToken} />}

          {/* Veto */}
          {report.veto.vetoed && (
            <div className="bg-red-50/80 border border-ink/15 rounded-lg p-4 relative overflow-hidden">
              <span className="absolute left-0 top-0 bottom-0 w-1 bg-red-500" aria-hidden />
              <p className="font-semibold text-red-700 mb-1.5 pl-2">一票否决触发</p>
              <ul className="text-sm text-red-700/90 space-y-1 pl-2">
                {report.veto.reasons.map((r, i) => <li key={i}>• {r}</li>)}
              </ul>
            </div>
          )}

          {/* Dimensions (Layer 1) */}
          <section className="space-y-3">
            <h2 className="text-xs font-medium uppercase tracking-wide text-ink/40">五维评估</h2>
            <div className="grid gap-3">
              {Object.values(report.dimensions).map((dim) => (
                <DimensionCard key={dim.name} {...dim} />
              ))}
            </div>
          </section>

          {/* Cross Validation */}
          {report.crossValidation && (
            <div className="bg-white border border-ink/15 rounded-lg p-4 relative overflow-hidden">
              <span
                className={`absolute left-0 top-0 bottom-0 w-1 ${report.crossValidation.consistent ? "bg-green-500" : "bg-amber-400"}`}
                aria-hidden
              />
              <div className="text-sm font-semibold mb-2 pl-2">双源价格校验</div>
              <ul className="text-xs text-ink/70 space-y-1.5 pl-2">
                <li>• DEXScreener: ${report.crossValidation.dexScreenerPrice.toPrecision(4)}</li>
                <li>• CoinGecko: ${report.crossValidation.coinGeckoPrice.toPrecision(4)}</li>
                <li>{report.crossValidation.consistent
                  ? `✓ 偏差 ${report.crossValidation.priceDiffPct.toFixed(2)}%，双源一致`
                  : `⚠ 偏差 ${report.crossValidation.priceDiffPct.toFixed(2)}%，可能存在延迟或操纵`}
                </li>
                {report.crossValidation.volumeDiffPct !== null && (
                  <li>• 成交量偏差: {report.crossValidation.volumeDiffPct.toFixed(1)}%</li>
                )}
              </ul>
            </div>
          )}

          {/* Deep Data (Layer 2 - Expandable) */}
          <DeepDataSection report={report} />

          {/* AI Interpretation */}
          <section>
            <h2 className="text-xs font-medium uppercase tracking-wide text-ink/40 mb-3">AI 深度解读</h2>
            <InterpretCards interp={interp} />
          </section>

          {/* Chat */}
          <ChatSection report={report} />

          {/* Comments */}
          <CommentSection address={address} />
        </div>

        <div className="lg:col-span-7 lg:sticky lg:top-4 order-1 lg:order-2 space-y-3">
          {/* Spacer title matches 市场概览 label so chart card aligns with metric cards */}
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink/40">K 线</h2>
          <KlineChartCard report={report} hideTitle />
        </div>
      </div>

      {/* Full-width K-line AI analysis */}
      <KlineAiPanel report={report} />

      {/* Disclaimer */}
      <p className="text-xs text-ink/40 border-t border-ink/10 pt-4">
        以上分析由规则引擎与 K 线指标自动生成，AI 解读基于结构化数据，不构成任何投资建议 (NFA)。
      </p>
    </div>
  );
}

// --- Stock Token Info Panel ---
interface StockTokenData {
  isStockToken: boolean;
  issuer: string | null;
  isVerifiedIssuer: boolean;
  underlyingTicker: string | null;
  underlyingName: string | null;
  tokenType: "single" | "etf" | "leveraged" | null;
  warnings: string[];
  anchor?: { onChainPrice: number; realStockPrice: number | null; deviationPct: number | null; status: string };
  isSuspectedFake?: boolean;
  fakeReason?: string | null;
  tradingVenue?: "dex" | "cex" | "unknown";
  cexInfo?: { exchange: string; pair: string; price: number; volume24hUsd: number | null };
}

function StockTokenPanel({ stock }: { stock: StockTokenData }) {
  const anchorColor = {
    anchored: "text-green-600",
    minor_deviation: "text-amber-600",
    major_deviation: "text-red-600",
    no_data: "text-ink/50",
  }[stock.anchor?.status || "no_data"];

  const anchorLabel = {
    anchored: "锚定正常",
    minor_deviation: "轻微偏差",
    major_deviation: "严重偏离",
    no_data: "无股价数据",
  }[stock.anchor?.status || "no_data"];

  return (
    <div className="bg-blue-50/40 border border-blue-300 rounded p-4 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded">股票代币化</span>
        {stock.isVerifiedIssuer && <span className="text-xs bg-green-100 text-green-600 px-2 py-0.5 rounded">已验证发行商</span>}
        {stock.tradingVenue === "cex" && <span className="text-xs bg-purple-900 text-purple-300 px-2 py-0.5 rounded">CEX 交易（无 DEX 池）</span>}
        {stock.isSuspectedFake && <span className="text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded">疑似假币</span>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
        <div><span className="text-ink/50">发行商：</span><span className="text-ink/80">{stock.issuer || "未知"}</span></div>
        <div><span className="text-ink/50">标的：</span><span className="text-ink/80">{stock.underlyingName || "未识别"} {stock.underlyingTicker ? `($${stock.underlyingTicker})` : ""}</span></div>
        <div><span className="text-ink/50">类型：</span><span className="text-ink/80">{stock.tokenType === "leveraged" ? "杠杆" : stock.tokenType === "etf" ? "ETF" : "单一股票"}</span></div>
        <div>
          <span className="text-ink/50">锚定：</span>
          <span className={anchorColor}>
            {anchorLabel}
            {stock.anchor?.deviationPct !== null && stock.anchor?.deviationPct !== undefined ? ` (${stock.anchor.deviationPct > 0 ? "+" : ""}${stock.anchor.deviationPct}%)` : ""}
          </span>
        </div>
      </div>

      {stock.anchor?.realStockPrice && (
        <p className="text-[11px] text-ink/50">
          真实股价 ${stock.anchor.realStockPrice.toFixed(2)} | {stock.tradingVenue === "cex" ? "CEX 价" : "链上"} ${stock.anchor.onChainPrice.toFixed(2)}
        </p>
      )}

      {stock.cexInfo && (
        <p className="text-[11px] text-ink/50">
          交易市场：{stock.cexInfo.exchange} ({stock.cexInfo.pair}) | 价格 ${stock.cexInfo.price}
          {stock.cexInfo.volume24hUsd ? ` | 24h 量 $${stock.cexInfo.volume24hUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : ""}
        </p>
      )}

      {stock.tradingVenue === "cex" && (
        <p className="text-[11px] text-blue-600">
          此代币筹码由交易所托管，链上几乎无流通，流动性/筹码维度不适用，请以 CEX 数据为准
        </p>
      )}

      {stock.isSuspectedFake && stock.fakeReason && (
        <p className="text-xs text-red-600 mt-1">{stock.fakeReason}</p>
      )}

      {stock.warnings.length > 0 && (
        <div className="text-xs text-amber-600 space-y-0.5">
          {stock.warnings.map((w, i) => <p key={i}>⚠ {w}</p>)}
        </div>
      )}

      <p className="text-[10px] text-ink/40 pt-1">
        注：股票代币的 Mint/Freeze 权限和高集中度是发行商合规要求，评分系统基于通用逻辑，请结合此面板综合判断
      </p>
    </div>
  );
}

// --- Comment Section ---
interface Comment {
  id: string;
  text: string;
  author: string;
  createdAt: number;
}

function CommentSection({ address }: { address: string }) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [text, setText] = useState("");
  const [author, setAuthor] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!address) return;
    fetch(`/api/comments?address=${encodeURIComponent(address)}`)
      .then((r) => r.json())
      .then((data) => setComments(data.comments || []))
      .catch(() => {});
  }, [address]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, text: text.trim(), author: author.trim() || "匿名" }),
      });
      const data = await res.json();
      if (data.comment) {
        setComments((prev) => [data.comment, ...prev]);
        setText("");
      }
    } catch { /* ignore */ }
    setSubmitting(false);
  }

  return (
    <div className="border-t border-ink/10 pt-4">
      <h2 className="text-sm font-medium text-ink/60 mb-3">社区讨论</h2>

      <form onSubmit={handleSubmit} className="space-y-2 mb-4">
        <div className="flex gap-2">
          <input
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder="昵称（选填）"
            className="w-28 bg-white border border-ink/15 rounded px-2 py-1.5 text-xs focus:outline-none focus:border-ink/30"
          />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="发表你的看法..."
            className="flex-1 bg-white border border-ink/15 rounded px-3 py-1.5 text-xs focus:outline-none focus:border-ink/30"
          />
          <button
            type="submit"
            disabled={submitting || !text.trim()}
            className="bg-cream border border-ink/15 rounded px-3 py-1.5 text-xs hover:bg-cream disabled:opacity-40"
          >
            发送
          </button>
        </div>
      </form>

      <div className="space-y-2 max-h-80 overflow-y-auto">
        {comments.length === 0 && <p className="text-xs text-ink/40">暂无评论，成为第一个发言的人</p>}
        {comments.map((c) => (
          <div key={c.id} className="bg-white rounded p-2.5">
            <div className="flex justify-between items-center mb-1">
              <span className="text-xs font-medium text-ink/80">{c.author}</span>
              <span className="text-[10px] text-ink/40">{new Date(c.createdAt).toLocaleString("zh-CN")}</span>
            </div>
            <p className="text-xs text-ink/60">{c.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ReportPage() {
  return (
    <Suspense fallback={<div className="text-center py-20 text-ink/60">加载中...</div>}>
      <ReportContent />
    </Suspense>
  );
}
