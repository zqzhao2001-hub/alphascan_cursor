import type { NewRiskCheck } from "./analyze-new";

/** Neutral product tags. A token may carry several at once. */
export type TokenTag =
  | "官方/国策相关"
  | "政策/能源相关"
  | "金融/储备相关"
  | "科技品牌相关"
  | "券商/交易所相关"
  | "美股相关"
  | "政治人物相关"
  | "体育赛事相关"
  | "中文热点"
  | "AI 相关"
  | "动物/Meme"
  | "发射/玩梗"
  | "成熟协议"
  | "有官网社媒"
  | "无门面"
  | "无法卖出风险"
  | "交易税率偏高"
  | "增发权限未关"
  | "冻结权限未关"
  | "持仓集中"
  | "内部预埋迹象"
  | "捆绑买入"
  | "机器人狙击偏多"
  | "流动性极低"
  | "流动性偏低"
  | "成交异常"
  | "卖盘偏多"
  | "数据不足"
  | "链上数据有限"
  | "排雷通过"
  | "需谨慎"
  | "高危";

const BLUECHIP = new Set(
  ["uni", "uniswap", "aero", "aerodrome", "pengu", "pump", "lit", "lighter", "bless", "zig", "grvt"].map((s) =>
    s.toLowerCase()
  )
);

const RISK_TAG_SET = new Set<string>([
  "无法卖出风险",
  "交易税率偏高",
  "增发权限未关",
  "冻结权限未关",
  "持仓集中",
  "内部预埋迹象",
  "捆绑买入",
  "机器人狙击偏多",
  "流动性极低",
  "流动性偏低",
  "成交异常",
  "卖盘偏多",
  "数据不足",
  "链上数据有限",
  "排雷通过",
  "需谨慎",
  "高危",
  "有官网社媒",
  "无门面",
]);

function hay(symbol: string, name: string): string {
  return `${symbol || ""} ${name || ""}`.toLowerCase();
}

const LEGACY_STRIP = new Set(["热门池", "热门上榜", "打新池", "上线≤1天", "上线≤3天", "上线≤7天"]);

function uniqTags(tags: TokenTag[]): TokenTag[] {
  return [...new Set(tags.filter((t) => !LEGACY_STRIP.has(t)))];
}

/** Narrative + pool tags from name/symbol/category (works for historical rows). */
export function deriveNarrativeTags(input: {
  symbol: string;
  name: string;
  category?: string | null;
  ageTier?: string | null;
}): TokenTag[] {
  const tags = new Set<TokenTag>();
  const s = hay(input.symbol, input.name);
  const raw = `${input.symbol || ""}${input.name || ""}`;

  if (
    /united states|us\b|usa\b|america|american|potus|federal|national trust|relief program|asset plan/.test(s)
  ) {
    tags.add("官方/国策相关");
  }
  if (/oil|petroleum|crude|石油|能源|华子|strategic.*oil|exchange oil/.test(s)) {
    tags.add("政策/能源相关");
  }
  if (/treasury|reserve|trust fund|exchange currency|bridge currency/.test(s)) {
    tags.add("金融/储备相关");
  }
  if (/openai|google|tesla|apple|nvidia|microsoft|meta\b|amazon/.test(s)) {
    tags.add("科技品牌相关");
  }
  if (/robinhood|\bhood\b|binance|coinbase/.test(s)) {
    tags.add("券商/交易所相关");
  }
  if (/\bnvda\b|\brtx\b|stock|stocks|美股/.test(s)) {
    tags.add("美股相关");
  }
  if (/carlson|tucker|trump|biden|election|2028|总统|竞选/.test(s)) {
    tags.add("政治人物相关");
  }
  if (/asian games|olympic|亚运|奥运|world cup/.test(s)) {
    tags.add("体育赛事相关");
  }
  if (/[\u4e00-\u9fff]{2,}/.test(raw)) {
    tags.add("中文热点");
  }
  if (/\bai\b|openai|agent|gpt|llm/.test(s)) {
    tags.add("AI 相关");
  }
  if (/dog|cat|monkey|pengu|frog|frong|cate|pepe|wojak|bull|dickbutt|grass/.test(s)) {
    tags.add("动物/Meme");
  }
  if (/pump|moon|liftoff|useless|magic internet|degen|rocket/.test(s)) {
    tags.add("发射/玩梗");
  }
  if (BLUECHIP.has(input.symbol.trim().toLowerCase()) || /uniswap|aerodrome|pudgy/.test(s)) {
    tags.add("成熟协议");
  }

  return [...tags];
}

/** Risk tags from new-listing checks + verdict. */
export function deriveRiskTags(input: {
  riskVerdict?: string | null;
  overallVerdict?: string | null;
  checks?: NewRiskCheck[] | null;
  dataSource?: string | null;
}): TokenTag[] {
  const tags = new Set<TokenTag>();

  if (input.riskVerdict === "safe") tags.add("排雷通过");
  else if (input.riskVerdict === "caution") tags.add("需谨慎");
  else if (input.riskVerdict === "high_risk") tags.add("高危");
  else if (input.overallVerdict === "red") tags.add("高危");
  else if (input.overallVerdict === "yellow") tags.add("需谨慎");

  if (input.dataSource === "blockscout" || input.dataSource === "none") {
    tags.add("链上数据有限");
  }

  for (const c of input.checks || []) {
    if (c.status === "ok") {
      if (c.key === "social") tags.add("有官网社媒");
      continue;
    }
    if (c.status === "unknown") {
      tags.add("数据不足");
      if (c.key === "coverage") tags.add("链上数据有限");
      continue;
    }
    switch (c.key) {
      case "honeypot":
        if (c.status === "danger" && /貔貅|无法卖出/.test(c.detail + c.impact)) tags.add("无法卖出风险");
        else tags.add("交易税率偏高");
        break;
      case "authority":
        if (/Mint|增发/.test(c.detail)) tags.add("增发权限未关");
        if (/Freeze|冻结/.test(c.detail)) tags.add("冻结权限未关");
        if (!tags.has("增发权限未关") && !tags.has("冻结权限未关")) tags.add("增发权限未关");
        break;
      case "concentration":
        tags.add("持仓集中");
        break;
      case "insider":
        if (/老鼠仓/.test(c.detail) || c.status === "danger") tags.add("内部预埋迹象");
        if (/捆绑/.test(c.detail)) tags.add("捆绑买入");
        if (/狙击/.test(c.detail)) tags.add("机器人狙击偏多");
        break;
      case "wash_rug":
        tags.add("成交异常");
        break;
      case "liquidity":
        if (c.status === "danger") tags.add("流动性极低");
        else tags.add("流动性偏低");
        break;
      case "volume_flow":
        if (/卖|抛压|买卖比/.test(c.detail)) tags.add("卖盘偏多");
        if (/刷量|异常高|热度虚/.test(c.detail)) tags.add("成交异常");
        if (!tags.has("卖盘偏多") && !tags.has("成交异常")) tags.add("成交异常");
        break;
      case "social":
        tags.add("无门面");
        break;
      case "no_data":
      case "coverage":
        tags.add("数据不足");
        break;
      default:
        break;
    }
  }

  return [...tags];
}

/** Build tags at analysis time (narrative + risk from checks). */
export function buildTagsForAnalysis(input: {
  symbol: string;
  name: string;
  category?: string | null;
  ageTier?: string | null;
  riskVerdict?: string | null;
  overallVerdict?: string | null;
  checks?: NewRiskCheck[] | null;
  dataSource?: string | null;
}): TokenTag[] {
  return uniqTags([...deriveNarrativeTags(input), ...deriveRiskTags(input)]);
}

/** Resolve tags for API/UI: prefer stored risk tags, always refresh narrative/pool. */
export function resolveTagsForRecord(input: {
  symbol: string;
  name: string;
  category?: string | null;
  ageTier?: string | null;
  riskVerdict?: string | null;
  overallVerdict?: string | null;
  tagsJson?: string | null;
}): TokenTag[] {
  const stored = parseTags(input.tagsJson);
  const narrative = deriveNarrativeTags(input);
  const storedRisk = stored.filter((t) => RISK_TAG_SET.has(t)) as TokenTag[];
  if (storedRisk.length > 0) return uniqTags([...narrative, ...storedRisk]);
  return uniqTags([...narrative, ...deriveRiskTags(input)]);
}

export function serializeTags(tags: TokenTag[]): string {
  return JSON.stringify(tags);
}

export function parseTags(raw: string | null | undefined): TokenTag[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v.filter((x) => typeof x === "string") as TokenTag[]) : [];
  } catch {
    return [];
  }
}
