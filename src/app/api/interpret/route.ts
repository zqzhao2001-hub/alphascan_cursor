import { NextRequest } from "next/server";
import type { TokenReport } from "@/lib/types";
import { findSimilarCases, formatCaseMatch } from "@/lib/case-library";

export interface InterpretationResult {
  oneLiner: string;
  coreRisks: string[];
  historicalMatch: string;
  scenarios: { worst: string; neutral: string; best: string };
  riskManagement: string;
}

export interface CexInterpretResult {
  sections: { title: string; content: string; sentiment: "positive" | "negative" | "neutral" }[];
}

export interface StockDimension {
  key: string;
  title: string;
  value: string;
  detail: string;
  /** Plain-language explanation of what this means for the user */
  impact: string;
  sentiment: "positive" | "negative" | "neutral";
}

export interface StockInterpretResult {
  verdict: string;
  dimensions: StockDimension[];
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const type: string = body.type || "onchain";
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.LLM_BASE_URL || "https://api.openai.com/v1";
  const model = process.env.LLM_INTERPRET_MODEL || "deepseek-v4-pro";

  if (type === "stock") {
    return handleStockInterpret(body.report, apiKey, baseUrl, model);
  }

  if (type === "cex") {
    return handleCexInterpret(body.report, apiKey, baseUrl, model);
  }

  const report = body.report as TokenReport;

  if (!apiKey || apiKey === "sk-your-key-here") {
    const fallback = generateFallbackStructured(report);
    return new Response(JSON.stringify(fallback), {
      headers: { "Content-Type": "application/json" },
    });
  }

  const systemPrompt = `你是 AlphaScan AI 的代币分析师。基于规则引擎数据做深度解读。

输出必须严格按以下 JSON 格式（不要输出任何其他文字）：
{
  "oneLiner": "15字以内一句话判决，犀利直白",
  "coreRisks": ["风险点1（一句话）", "风险点2"],
  "historicalMatch": "与哪个历史案例/模式相似，简述结局",
  "scenarios": {
    "worst": "最坏情景（一句话）",
    "neutral": "中性情景（一句话）",
    "best": "最好情景（一句话）"
  },
  "riskManagement": "如果仍决定入场的仓位/止损建议（一句话）"
}

绝对规则：
- 不说"建议买入/卖出"，只说"如果你决定入场"
- 所有判断基于提供的数据，不编造数据点
- coreRisks 最多3条，每条不超过20字
- oneLiner 必须直击要害，像老手对新手说的一句提醒`;

  const userPrompt = buildUserPrompt(report);

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        stream: false,
        max_tokens: 500,
        temperature: 0.7,
      }),
    });

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || "";

    try {
      const parsed = JSON.parse(content) as InterpretationResult;
      return new Response(JSON.stringify(parsed), {
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      const fallback = generateFallbackStructured(report);
      fallback.oneLiner = content.slice(0, 30) || fallback.oneLiner;
      return new Response(JSON.stringify(fallback), {
        headers: { "Content-Type": "application/json" },
      });
    }
  } catch {
    const fallback = generateFallbackStructured(report);
    return new Response(JSON.stringify(fallback), {
      headers: { "Content-Type": "application/json" },
    });
  }
}

function buildUserPrompt(report: TokenReport): string {
  const dims = report.dimensions;
  const narrativeDetails = dims.narrative.details.join("、");
  const lines = [
    `代币: ${report.symbol} (${report.name})`,
    `链: ${report.chain}`,
    `总判决: ${report.overallVerdict} (${report.overallScore}/100)`,
    `一票否决: ${report.veto.vetoed ? report.veto.reasons.join("；") : "无"}`,
    `合约安全: ${dims.contractSecurity.score}/100 - ${dims.contractSecurity.details.join("、")}`,
    `筹码结构: ${dims.tokenDistribution.score}/100 - ${dims.tokenDistribution.details.join("、")}`,
    `流动性: ${dims.liquidityHealth.score}/100 - ${dims.liquidityHealth.details.join("、")}`,
    `聪明钱: ${dims.smartMoney.score}/100 - ${dims.smartMoney.details.join("、")}`,
    `叙事热度: ${dims.narrative.score}/100 - ${narrativeDetails}`,
  ];
  return lines.join("\n");
}

function generateFallbackStructured(report: TokenReport): InterpretationResult {
  const dims = report.dimensions;

  let oneLiner = "";
  if (report.veto.vetoed) {
    oneLiner = "致命硬伤，碰都别碰";
  } else if (report.overallVerdict === "red") {
    oneLiner = "多维亮红灯，风险远大于收益";
  } else if (report.overallVerdict === "yellow") {
    oneLiner = "有风险敞口，需要更多信号确认";
  } else {
    oneLiner = "未发现已知高危信号";
  }

  const coreRisks: string[] = [];
  if (report.veto.vetoed) {
    coreRisks.push(...report.veto.reasons.slice(0, 3));
  } else {
    if (dims.contractSecurity.verdict === "red") coreRisks.push(dims.contractSecurity.details[0]);
    if (dims.liquidityHealth.verdict === "red") coreRisks.push(dims.liquidityHealth.details[0]);
    if (dims.tokenDistribution.verdict === "red") coreRisks.push(dims.tokenDistribution.details[0]);
    if (dims.narrative.verdict === "red") coreRisks.push(dims.narrative.details[0]);
  }
  if (coreRisks.length === 0) coreRisks.push("当前数据面未发现明显风险因子");

  let historicalMatch = "当前特征暂无高相似度历史案例匹配";
  const goplus = (report.rawData?.goplus || {}) as Record<string, unknown>;
  const dex = (report.rawData?.dexscreener || null) as Parameters<typeof findSimilarCases>[1];
  const cases = findSimilarCases(goplus as never, dex);
  if (cases.length > 0) {
    historicalMatch = formatCaseMatch(cases);
  } else if (report.veto.vetoed || report.overallScore < 30) {
    historicalMatch = "低分 + 合约风险的组合是典型 rug pull 前兆模式";
  }

  const liq = dims.liquidityHealth.score;
  const scenarios = {
    worst: report.veto.vetoed
      ? "已触发一票否决，入场即可能归零"
      : liq < 30
        ? "流动性过浅，大单即可砸穿，可能瞬间归零"
        : "项目方抛售或撤池导致 -80% 以上",
    neutral: report.overallScore < 50
      ? "无明确催化剂，缓慢阴跌 -30% ~ -50%"
      : "维持震荡，等待下一个催化剂",
    best: report.overallScore >= 70
      ? "叙事持续发酵，短期有向上空间"
      : "短暂反弹后仍面临抛压",
  };

  const riskManagement = report.veto.vetoed
    ? "建议完全回避"
    : report.overallScore < 40
      ? "若执意入场，仓位不超过总资金 1%，做好归零准备"
      : "若入场，建议仓位不超过总资金 3%，止损设于 -30%";

  return { oneLiner, coreRisks, historicalMatch, scenarios, riskManagement };
}

async function handleCexInterpret(
  report: Record<string, unknown>,
  apiKey: string | undefined,
  baseUrl: string,
  model: string,
): Promise<Response> {
  const st = report.stockToken as Record<string, unknown> | null;
  const anchor = st?.anchor as Record<string, unknown> | null;

  const sysPrompt = `你是 AlphaScan AI 的股票代币分析师。针对 CEX 托管的股票代币（bStocks）给出简洁解读。
输出 JSON 格式：
{
  "sections": [
    {"title": "...", "content": "...", "sentiment": "positive|negative|neutral"}
  ]
}
sections 包含 3-4 个部分：产品定位、价格锚定分析、投资者须知、总结建议。每段 content 50字以内。sentiment 表示该段整体情绪。`;

  const lines = [
    `代币: ${report.symbol} (${report.name})`,
    `类型: ${(report as Record<string, unknown>).isBStock ? "Binance bStocks" : "CEX 代币"}`,
    `价格: $${report.price}`,
    `市值: $${report.marketCap}`,
    `CMC排名: ${report.cmcRank || "N/A"}`,
    `流通量: ${report.circulatingSupply}`,
    `24h量: $${report.volume24hUsd}`,
    `24h涨跌: ${report.priceChangePct24h}%`,
  ];
  if (st) {
    lines.push(`发行商: ${st.issuer}`);
    lines.push(`标的股票: ${st.underlyingTicker}`);
    lines.push(`类型: ${st.tokenType}`);
    if (anchor) {
      lines.push(`锚定状态: ${anchor.status}`);
      lines.push(`真实股价: $${anchor.realStockPrice}`);
      lines.push(`偏差: ${anchor.deviationPct}%`);
    }
  }

  if (!apiKey || apiKey === "sk-your-key-here") {
    return new Response(JSON.stringify(buildCexFallback(report)), {
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: sysPrompt },
          { role: "user", content: lines.join("\n") },
        ],
        stream: false,
        max_tokens: 400,
        temperature: 0.7,
      }),
    });
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(content) as CexInterpretResult;
    return new Response(JSON.stringify(parsed), {
      headers: { "Content-Type": "application/json" },
    });
  } catch {
    return new Response(JSON.stringify(buildCexFallback(report)), {
      headers: { "Content-Type": "application/json" },
    });
  }
}

function buildCexFallback(report: Record<string, unknown>): CexInterpretResult {
  const st = report.stockToken as Record<string, unknown> | null;
  const anchor = st?.anchor as Record<string, unknown> | null;
  const sections: CexInterpretResult["sections"] = [];

  sections.push({
    title: "产品定位",
    content: `${report.symbol} 是由 ${st?.issuer || "交易所"} 发行的股票代币化产品，锚定真实股票价格。`,
    sentiment: "neutral",
  });

  if (anchor) {
    const status = anchor.status as string;
    sections.push({
      title: "价格锚定",
      content: status === "anchored"
        ? `当前价格与真实股价偏差极小，锚定机制运作正常。`
        : status === "minor_deviation"
          ? `与真实股价存在轻微偏差(${anchor.deviationPct}%)，通常交易时段内会收敛。`
          : `与真实股价偏差较大(${anchor.deviationPct}%)，可能处于非交易时段或流动性不足。`,
      sentiment: status === "anchored" ? "positive" : status === "minor_deviation" ? "neutral" : "negative",
    });
  }

  sections.push({
    title: "投资者须知",
    content: "该代币由交易所托管，不可链上转移，需信任交易所的赎回承诺。",
    sentiment: "neutral",
  });

  const vol = report.volume24hUsd as number | null;
  sections.push({
    title: "流动性评估",
    content: vol && vol > 100000 ? "日交易量充足，正常单量可顺利成交。" : "日交易量偏低，大单可能产生较大滑点。",
    sentiment: vol && vol > 100000 ? "positive" : "negative",
  });

  return { sections };
}

async function handleStockInterpret(
  report: Record<string, unknown>,
  apiKey: string | undefined,
  baseUrl: string,
  model: string,
): Promise<Response> {
  const st = (report.stockToken || {}) as Record<string, unknown>;
  const anchor = (st.anchor || {}) as Record<string, unknown>;
  const signals = (st.signals || {}) as Record<string, unknown>;
  const gap = signals.gapExpectation as Record<string, unknown> | null;
  const fund = (st.fundamentals || {}) as Record<string, unknown>;
  const earn = st.earnings as Record<string, unknown> | null;
  const actions = (fund.recentActions || []) as Array<Record<string, unknown>>;

  const sysPrompt = `你是 AlphaScan AI 的股票代币分析师。分析对象是"股票代币化"资产（bStocks/xStocks），它锚定真实美股、24/7 交易，但底层美股定时休市。
重要认知：
- 这不是加密原生资产，不要套用合约安全/筹码结构等加密评分。
- 美股休市时代币价格漂移是正常的，反映市场对下次开盘的预期，不是脱锚。
- 代币价值 100% 来自标的股票，风险属性继承该股票。
- 临近财报日波动率会显著放大，休市跳空风险最大。
- 除息/拆股日的价格突变是公司行为，不是脱锚。

严格输出以下 JSON（不要输出其他文字）：
{
  "verdict": "20字以内一句话判决",
  "dimensions": [
    {"key":"anchor","title":"锚定健康度","value":"简短结论","detail":"专业分析一句话","impact":"通俗解释这对普通投资者意味着什么","sentiment":"positive|negative|neutral"},
    {"key":"gap","title":"休市跳空预期","value":"如 预期开盘+2%","detail":"...","impact":"...","sentiment":"..."},
    {"key":"earnings","title":"财报邻近度","value":"如 3天后财报","detail":"...","impact":"...","sentiment":"..."},
    {"key":"position","title":"位置与趋势","value":"如 52周区间78%","detail":"...","impact":"...","sentiment":"..."},
    {"key":"liquidity","title":"流动性与滑点","value":"...","detail":"...","impact":"...","sentiment":"..."},
    {"key":"risk","title":"结构性风险","value":"...","detail":"...","impact":"...","sentiment":"..."},
    {"key":"underlying","title":"标的背景","value":"...","detail":"...","impact":"...","sentiment":"neutral"}
  ]
}
- detail 是专业硬核分析，50字以内。
- impact 是用大白话解释"这对你的操作/决策有什么影响"，40字以内，口语化、不用术语。
- value 要短。若无财报数据可省略 earnings 维度。`;

  const lines = [
    `代币: ${report.symbol} (${report.name})`,
    `标的股票: ${st.underlyingName} (${st.underlyingTicker})`,
    `标的全称: ${st.underlyingLongName || "N/A"}`,
    `代币类型: ${st.tokenType}`,
    `发行商: ${st.issuer}（${st.isVerifiedIssuer ? "已验证" : "未验证"}）`,
    `代币价: $${report.price}`,
    `真实股价: $${anchor.realStockPrice ?? "N/A"}`,
    `当前时段: ${anchor.session}`,
    `锚定状态: ${anchor.status}（${anchor.deviationLabel}）`,
    `偏差: ${anchor.deviationPct ?? "N/A"}%`,
    `休市跳空预期: ${gap ? `${gap.direction} ${gap.pct}%` : "N/A（盘中）"}`,
    `52周位置: ${signals.position52w ?? "N/A"}% (距高点${signals.distanceToHighPct ?? "?"}%, 距低点${signals.distanceToLowPct ?? "?"}%)`,
    `当日涨跌: ${signals.dayChangePct ?? "N/A"}%`,
    `24/7情绪: ${signals.sentiment}`,
    `代币化渗透率: ${signals.penetrationPct ?? "N/A"}% (${signals.penetrationTier})`,
    `行业: ${fund.industry ?? "N/A"} | Beta: ${fund.beta ?? "N/A"}`,
    `下次财报: ${earn ? `${earn.nextDate}（${earn.daysUntil}天后，${earn.hour}）` : "N/A"}`,
    `近期公司行为: ${actions.length > 0 ? actions.map((a) => `${a.detail}(${a.daysFromNow}天)`).join("、") : "无"}`,
    `市值: $${report.marketCap}`,
    `24h量: $${report.volume24hUsd}`,
  ];

  if (!apiKey || apiKey === "sk-your-key-here") {
    return new Response(JSON.stringify(buildStockFallback(report)), {
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: sysPrompt },
          { role: "user", content: lines.join("\n") },
        ],
        stream: false,
        max_tokens: 700,
        temperature: 0.7,
      }),
    });
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(content) as StockInterpretResult;
    if (!parsed.dimensions || parsed.dimensions.length === 0) throw new Error("empty");
    return new Response(JSON.stringify(parsed), {
      headers: { "Content-Type": "application/json" },
    });
  } catch {
    return new Response(JSON.stringify(buildStockFallback(report)), {
      headers: { "Content-Type": "application/json" },
    });
  }
}

function buildStockFallback(report: Record<string, unknown>): StockInterpretResult {
  const st = (report.stockToken || {}) as Record<string, unknown>;
  const anchor = (st.anchor || {}) as Record<string, unknown>;
  const signals = (st.signals || {}) as Record<string, unknown>;
  const gap = signals.gapExpectation as { direction: string; pct: number } | null;
  const session = anchor.session as string;
  const fund = (st.fundamentals || {}) as Record<string, unknown>;
  const earn = st.earnings as { nextDate: string; daysUntil: number; hour: string; isNear: boolean } | null;
  const actions = (fund.recentActions || []) as Array<{ type: string; detail: string; daysFromNow: number }>;
  const dims: StockDimension[] = [];

  // 1. Anchor
  const status = anchor.status as string;
  dims.push({
    key: "anchor",
    title: "锚定健康度",
    value: (anchor.deviationLabel as string) || "无数据",
    detail:
      status === "off_hours_drift"
        ? "当前美股休市，价格漂移属正常现象，反映市场对开盘的预期。"
        : status === "anchored"
          ? "代币价格与真实股价紧密贴合，套利机制运作正常。"
          : status === "no_data"
            ? "暂无真实股价参照，无法评估锚定质量。"
            : "盘中出现偏差，可能是流动性不足或套利延迟。",
    impact:
      status === "off_hours_drift"
        ? "别把现在的价差当成捡漏或暴雷，等美股开盘后价格才会归位。"
        : status === "anchored"
          ? "现在买卖的价格是公允的，不用担心买贵或卖亏。"
          : status === "no_data"
            ? "拿不到对标股价，建议自己去查一下真实股价再决定。"
            : "现在的价格可能偏离真实价值，下单前多留个心眼。",
    sentiment: status === "anchored" || status === "off_hours_drift" ? "positive" : status === "no_data" ? "neutral" : "negative",
  });

  // 2. Gap expectation
  if (gap) {
    dims.push({
      key: "gap",
      title: "休市跳空预期",
      value: `预期开盘 ${gap.pct > 0 ? "+" : ""}${gap.pct}%`,
      detail: gap.direction === "flat" ? "市场预期平开，情绪中性。" : `24/7 交易预示下次开盘${gap.direction === "up" ? "高开" : "低开"}。`,
      impact:
        gap.direction === "flat"
          ? "市场认为开盘不会有大变化，持仓可安心过夜。"
          : `市场在押注下次${gap.direction === "up" ? "高开，追进去要提防高开低走" : "低开，手里有货的可以考虑先减一点"}。`,
      sentiment: gap.direction === "up" ? "positive" : gap.direction === "down" ? "negative" : "neutral",
    });
  } else {
    dims.push({
      key: "gap",
      title: "休市跳空预期",
      value: "美股盘中",
      detail: "当前处于美股交易时段，代币价格与正股实时同步。",
      impact: "现在价格跟着美股实时走，看到的就是真实价格。",
      sentiment: "neutral",
    });
  }

  // 2.5 Earnings proximity
  if (earn && earn.daysUntil != null && earn.daysUntil >= 0) {
    const hourLabel = earn.hour === "amc" ? "盘后" : earn.hour === "bmo" ? "盘前" : "";
    dims.push({
      key: "earnings",
      title: "财报邻近度",
      value: earn.daysUntil === 0 ? "今日财报" : `${earn.daysUntil}天后财报`,
      detail: earn.isNear
        ? `${earn.nextDate} ${hourLabel}发布财报，临近期波动率放大，休市跳空风险最高。`
        : `下次财报 ${earn.nextDate}，暂无临近事件风险。`,
      impact: earn.isNear
        ? "财报是暴涨暴跌的引信，短线想稳就轻仓，别在财报前重仓押注。"
        : "近期没有财报扰动，价格主要跟随大盘和行业情绪。",
      sentiment: earn.isNear ? "negative" : "neutral",
    });
  }

  // 2.6 Corporate actions (dividend/split within window)
  if (actions.length > 0) {
    const a = actions[0];
    dims.push({
      key: "corpaction",
      title: "公司行为",
      value: a.detail,
      detail:
        a.daysFromNow >= 0
          ? `${Math.abs(a.daysFromNow)}天后${a.type === "split" ? "拆股，价格将按比例调整" : "除息，价格会相应下调"}，属正常公司行为非脱锚。`
          : `${Math.abs(a.daysFromNow)}天前已发生${a.type === "split" ? "拆股" : "除息"}，价格突变属正常，非脱锚。`,
      impact:
        a.type === "split"
          ? "看到价格突然变成零头别慌，是拆股不是暴跌，你的总市值没变。"
          : "除息那天价格下调是正常的，等于把分红从股价里扣出来，别误以为是砸盘。",
      sentiment: "neutral",
    });
  }

  // 3. Position
  const pos = signals.position52w as number | null;
  if (pos != null) {
    dims.push({
      key: "position",
      title: "位置与趋势",
      value: `52周区间 ${pos}%`,
      detail:
        pos > 80 ? `接近52周高点（距高${signals.distanceToHighPct}%），追高需谨慎。`
        : pos < 20 ? `接近52周低点（距低${signals.distanceToLowPct}%），可能超跌或存基本面问题。`
        : "处于区间中部，无极端信号。",
      impact:
        pos > 80 ? "价格已经到一年来的高位，这时候追进去容易站岗，等回调更稳。"
        : pos < 20 ? "价格在一年低位，可能是便宜也可能是有问题，抄底前先搞清为什么跌。"
        : "价格不高不低，位置本身不提供明确的买卖理由。",
      sentiment: pos > 85 ? "negative" : pos < 15 ? "neutral" : "neutral",
    });
  }

  // 4. Liquidity
  const tier = signals.penetrationTier as string;
  dims.push({
    key: "liquidity",
    title: "流动性与滑点",
    value: tier === "deep" ? "明星标的" : tier === "niche" ? "长尾小众" : "常规",
    detail:
      tier === "niche"
        ? `代币化渗透率仅 ${signals.penetrationPct}%，订单簿薄，大单滑点大，偏差容忍度高。`
        : tier === "deep"
          ? "代币化程度高，流动性好，锚定紧密。"
          : "流动性中等，正常单量可成交。",
    impact:
      tier === "niche"
        ? "盘子小，买卖大额会把价格冲歪，建议小额分批进出，别指望能大进大出。"
        : tier === "deep"
          ? "盘子够大，正常买卖不用担心冲击价格。"
          : "常规量级交易问题不大，大单还是建议拆开下。",
    sentiment: tier === "niche" ? "negative" : tier === "deep" ? "positive" : "neutral",
  });

  // 5. Structural risk
  dims.push({
    key: "risk",
    title: "结构性风险",
    value: st.isVerifiedIssuer ? "发行商已验证" : "发行商未验证",
    detail: "代币由交易所/发行商托管，共享托管基础设施；托管方风险会导致所有同类代币同时脱锚。赎回通道仅美股时段开放。",
    impact: st.isVerifiedIssuer
      ? "你买的其实是发行方的兑付承诺，不是股票本身；正规发行方风险可控，但仍非绝对安全。"
      : "发行方来路不明，最坏情况可能无法兑付归零，务必谨慎或直接回避。",
    sentiment: st.isVerifiedIssuer ? "neutral" : "negative",
  });

  // 6. Underlying background (enriched with industry/beta when available)
  const industry = fund.industry as string | null;
  const beta = fund.beta as number | null;
  const betaNote = beta != null ? (beta > 1.3 ? `Beta ${beta.toFixed(2)}（高波动）` : beta < 0.8 ? `Beta ${beta.toFixed(2)}（防御型）` : `Beta ${beta.toFixed(2)}`) : "";
  const highBeta = beta != null && beta > 1.3;
  dims.push({
    key: "underlying",
    title: "标的背景",
    value: (st.underlyingLongName as string) || (st.underlyingName as string) || "未知",
    detail: `${industry ? `行业：${industry}。` : ""}${betaNote ? `${betaNote}。` : ""}代币价值 100% 来自标的股票 ${st.underlyingTicker || ""}，风险属性继承该股票。`,
    impact: highBeta
      ? "这只股票天生比大盘更能涨也更能跌，仓位要比买大盘股时更小。"
      : beta != null && beta < 0.8
        ? "这只股票波动比大盘温和，相对抗跌，适合稳健持有。"
        : "涨跌节奏跟标的股票走，买之前先了解这家公司在做什么。",
    sentiment: "neutral",
  });

  // Verdict
  let verdict = "股票代币，价值锚定真实股价";
  if (earn?.isNear) verdict = `临近财报（${earn.daysUntil}天），波动风险放大`;
  else if (status === "off_hours_drift") verdict = "美股休市中，价格漂移属正常";
  else if (status === "major_deviation") verdict = "盘中偏离较大，注意套利风险";
  else if (tier === "niche") verdict = "长尾小众标的，流动性偏薄需谨慎";
  else if (status === "anchored") verdict = "锚定健康，跟随正股波动";

  return { verdict, dimensions: dims };
}
