/**
 * Stock Token Detection & Evaluation Module
 * Identifies tokenized stocks (bStocks, xStocks, Backed, etc.)
 * and applies specialized scoring logic.
 */

export interface StockTokenInfo {
  isStockToken: boolean;
  issuer: string | null;
  isVerifiedIssuer: boolean;
  underlyingTicker: string | null;
  underlyingName: string | null;
  tokenType: "single" | "etf" | "leveraged" | null;
  warnings: string[];
}

export type MarketSession = "regular" | "pre" | "post" | "closed";

export interface AnchorCheck {
  onChainPrice: number;
  realStockPrice: number | null;
  deviationPct: number | null;
  status: "anchored" | "minor_deviation" | "major_deviation" | "off_hours_drift" | "no_data";
  session: MarketSession;
  /** During off-hours, the deviation IS the market's implied opening gap */
  impliedGapPct: number | null;
  /** Threshold tier applied based on token liquidity/penetration */
  liquidityTier: "star" | "normal" | "niche" | null;
  /** Human-readable label that respects the session context */
  deviationLabel: string;
}

/** Raw fields we pull from Yahoo Finance chart meta */
export interface StockQuoteMeta {
  price: number;
  previousClose: number | null;
  volume: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  longName: string | null;
  exchangeName: string | null;
  session: MarketSession;
  marketTime: number | null;
}

export interface StockSignals {
  /** Current price percentile within the 52-week range (0-100) */
  position52w: number | null;
  distanceToHighPct: number | null;
  distanceToLowPct: number | null;
  /** Off-hours implied opening gap */
  gapExpectation: { direction: "up" | "down" | "flat"; pct: number } | null;
  /** 24/7 sentiment thermometer derived from premium/discount */
  sentiment: "bullish" | "bearish" | "neutral";
  /** Day change vs previous close */
  dayChangePct: number | null;
  /** Tokenization penetration: token supply / underlying shares outstanding */
  penetrationPct: number | null;
  penetrationTier: "deep" | "normal" | "niche" | null;
}

export interface CorporateAction {
  type: "dividend" | "split";
  date: string;
  /** For dividend: cash amount; for split: ratio label like "10:1" */
  detail: string;
  /** Days from today (negative = past, positive = upcoming) */
  daysFromNow: number;
}

export interface StockFundamentals {
  industry: string | null;
  beta: number | null;
  marketCapMillion: number | null;
  /** Recent/upcoming corporate actions within +-14 days */
  recentActions: CorporateAction[];
}

// Known legitimate stock token issuers with their contract patterns
const VERIFIED_ISSUERS: Record<string, {
  name: string;
  chains: string[];
  addressPatterns?: string[];
  namePatterns: RegExp[];
}> = {
  backed: {
    name: "Backed Finance / Binance",
    chains: ["ethereum", "base", "polygon", "bsc"],
    namePatterns: [/\(bStocks\)$/i, /bStocks/i, /^.+ Tokenized bStocks$/i, /^Backed /i],
  },
  xstocks: {
    name: "xStocks (Parcl/Backed)",
    chains: ["solana"],
    namePatterns: [/xStock$/i, /^.+ xStock$/i],
  },
  swarm: {
    name: "Swarm Markets",
    chains: ["ethereum", "polygon"],
    namePatterns: [/^Swarm /i, /\(SMT\)$/i],
  },
  ondo: {
    name: "Ondo Finance",
    chains: ["ethereum", "solana"],
    namePatterns: [/^Ondo /i, /^OUSG/i, /^USDY/i],
  },
  tradr: {
    name: "Tradr",
    chains: ["base"],
    namePatterns: [/^Tradr /i],
  },
  graniteshares: {
    name: "GraniteShares (via Binance)",
    chains: ["bsc", "base"],
    namePatterns: [/^GraniteShares /i],
  },
  direxion: {
    name: "Direxion (via Binance)",
    chains: ["bsc", "base"],
    namePatterns: [/^Direxion /i],
  },
};

// Known stock tickers for price anchoring
const TICKER_EXTRACTION: Array<{ pattern: RegExp; ticker: string; name: string; type: "single" | "etf" | "leveraged" }> = [
  { pattern: /\bAAPL/i, ticker: "AAPL", name: "Apple", type: "single" },
  { pattern: /\bORCL/i, ticker: "ORCL", name: "Oracle", type: "single" },
  { pattern: /\bNVDA/i, ticker: "NVDA", name: "Nvidia", type: "single" },
  { pattern: /\bTSLA/i, ticker: "TSLA", name: "Tesla", type: "single" },
  { pattern: /\bMSFT/i, ticker: "MSFT", name: "Microsoft", type: "single" },
  { pattern: /\bAMZN/i, ticker: "AMZN", name: "Amazon", type: "single" },
  { pattern: /\bGOOGL?/i, ticker: "GOOGL", name: "Google", type: "single" },
  { pattern: /\bMETA\b/i, ticker: "META", name: "Meta", type: "single" },
  { pattern: /\bCRWV/i, ticker: "CRWV", name: "CoreWeave", type: "single" },
  { pattern: /\bINTC/i, ticker: "INTC", name: "Intel", type: "single" },
  { pattern: /\bAMD\b/i, ticker: "AMD", name: "AMD", type: "single" },
  { pattern: /\bCOIN\b/i, ticker: "COIN", name: "Coinbase", type: "single" },
  { pattern: /\bMSTR/i, ticker: "MSTR", name: "MicroStrategy", type: "single" },
  { pattern: /\bAXT/i, ticker: "AXTI", name: "AXT Inc", type: "single" },
  { pattern: /\bMRVL/i, ticker: "MRVL", name: "Marvell", type: "single" },
  { pattern: /\bQNT[BU]/i, ticker: "IONQ", name: "Quantinuum (非上市)", type: "single" },
  { pattern: /\bSNDK|SNXX/i, ticker: "WDC", name: "Western Digital (SNDK ETF)", type: "leveraged" },
  { pattern: /\bSPY\b|S&P.*500/i, ticker: "SPY", name: "S&P 500 ETF", type: "etf" },
  { pattern: /\bQQQ|UltraPro QQQ/i, ticker: "TQQQ", name: "ProShares UltraPro QQQ", type: "etf" },
  { pattern: /\bKOR[A-Z]*\b.*Korea|Korea.*Bull|South Korea/i, ticker: "EWY", name: "Korea ETF", type: "leveraged" },
  { pattern: /\bMU\b.*Bull|Bull.*\bMU\b|Direxion MU/i, ticker: "MU", name: "Micron (Leveraged)", type: "leveraged" },
];

// Detection patterns that indicate a stock token
const STOCK_TOKEN_PATTERNS: RegExp[] = [
  /bStocks?/i,
  /xStock/i,
  /Tokenized/i,
  /\bRWA\b/i,
  /Backed.*Finance/i,
  /GraniteShares/i,
  /Direxion/i,
  /\d[xX]\s*(Long|Short|Bull|Bear)/i,
  /Bull\s*\d[xX]/i,
  /Bear\s*\d[xX]/i,
];

export function detectStockToken(
  symbol: string,
  name: string,
  labels?: string[],
  website?: string
): StockTokenInfo {
  const combined = `${symbol} ${name} ${labels?.join(" ") || ""} ${website || ""}`;

  // Check if it matches stock token patterns
  const isStock = STOCK_TOKEN_PATTERNS.some((p) => p.test(combined));
  if (!isStock) {
    return { isStockToken: false, issuer: null, isVerifiedIssuer: false, underlyingTicker: null, underlyingName: null, tokenType: null, warnings: [] };
  }

  // Identify issuer
  let issuer: string | null = null;
  let isVerified = false;
  for (const [key, info] of Object.entries(VERIFIED_ISSUERS)) {
    if (info.namePatterns.some((p) => p.test(name) || p.test(symbol))) {
      issuer = info.name;
      isVerified = true;
      break;
    }
  }

  // Extract underlying ticker
  let underlyingTicker: string | null = null;
  let underlyingName: string | null = null;
  let tokenType: "single" | "etf" | "leveraged" | null = null;
  for (const entry of TICKER_EXTRACTION) {
    if (entry.pattern.test(combined)) {
      underlyingTicker = entry.ticker;
      underlyingName = entry.name;
      tokenType = entry.type;
      break;
    }
  }

  // Detect leveraged from name
  if (/\d[xX]\s*(Long|Bull)/i.test(name) || /Bull\s*\d[xX]/i.test(name)) {
    tokenType = "leveraged";
  }
  if (/\d[xX]\s*(Short|Bear)/i.test(name) || /Bear\s*\d[xX]/i.test(name)) {
    tokenType = "leveraged";
  }

  // Generate warnings
  const warnings: string[] = [];
  if (!isVerified) {
    warnings.push("未在已知正规发行商白名单中，请核实发行方身份");
  }
  if (tokenType === "leveraged") {
    warnings.push("杠杆代币：存在强制再平衡损耗，不适合长期持有");
  }

  return { isStockToken: true, issuer, isVerifiedIssuer: isVerified, underlyingTicker, underlyingName, tokenType, warnings };
}

// Fake token detection: compare against known legitimate addresses
const KNOWN_LEGIT_ADDRESSES: Record<string, string> = {
  // xStocks on Solana (Backed)
  AAPLx: "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
  // Binance bStocks on BSC (deployed by "bStocks: Deployer")
  AXTIB: "0x9BDC8B470dbf89DbCb123587C6f5E49ccA3463BE",
};

export function checkFakeToken(
  symbol: string,
  address: string,
): { isSuspectedFake: boolean; reason: string | null } {
  const knownAddr = KNOWN_LEGIT_ADDRESSES[symbol];
  if (knownAddr && knownAddr.toLowerCase() !== address.toLowerCase()) {
    return { isSuspectedFake: true, reason: `已知正版 ${symbol} 地址为 ${knownAddr.slice(0, 12)}...，当前地址不匹配` };
  }
  return { isSuspectedFake: false, reason: null };
}

/**
 * Determine the current US market session from Yahoo's currentTradingPeriod.
 * Weekends and holidays resolve to "closed".
 */
export function getMarketSession(
  tradingPeriod: { pre?: { start: number; end: number }; regular?: { start: number; end: number }; post?: { start: number; end: number } } | undefined,
  nowSec: number = Math.floor(Date.now() / 1000)
): MarketSession {
  if (!tradingPeriod) return "closed";
  const { pre, regular, post } = tradingPeriod;
  if (regular && nowSec >= regular.start && nowSec < regular.end) return "regular";
  if (pre && nowSec >= pre.start && nowSec < pre.end) return "pre";
  if (post && nowSec >= post.start && nowSec < post.end) return "post";
  return "closed";
}

/**
 * Fetch full quote meta from Yahoo Finance (free, no API key).
 * One request returns price, 52w range, volume, and trading-period info.
 */
export async function fetchStockQuote(ticker: string): Promise<StockQuoteMeta | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=1d`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const meta = data?.chart?.result?.[0]?.meta;
    if (!meta || typeof meta.regularMarketPrice !== "number") return null;

    return {
      price: meta.regularMarketPrice,
      previousClose: typeof meta.chartPreviousClose === "number" ? meta.chartPreviousClose : null,
      volume: typeof meta.regularMarketVolume === "number" ? meta.regularMarketVolume : null,
      fiftyTwoWeekHigh: typeof meta.fiftyTwoWeekHigh === "number" ? meta.fiftyTwoWeekHigh : null,
      fiftyTwoWeekLow: typeof meta.fiftyTwoWeekLow === "number" ? meta.fiftyTwoWeekLow : null,
      longName: meta.longName || meta.shortName || null,
      exchangeName: meta.fullExchangeName || meta.exchangeName || null,
      session: getMarketSession(meta.currentTradingPeriod),
      marketTime: typeof meta.regularMarketTime === "number" ? meta.regularMarketTime : null,
    };
  } catch {
    return null;
  }
}

/** Back-compat helper: just the spot price */
export async function fetchRealStockPrice(ticker: string): Promise<number | null> {
  const q = await fetchStockQuote(ticker);
  return q?.price ?? null;
}

/** Deviation thresholds (percent) by liquidity tier */
const TIER_THRESHOLDS: Record<"star" | "normal" | "niche", { minor: number; major: number }> = {
  star: { minor: 1, major: 3 },
  normal: { minor: 2, major: 5 },
  niche: { minor: 3, major: 8 },
};

const SESSION_LABEL: Record<MarketSession, string> = {
  regular: "美股盘中",
  pre: "美股盘前",
  post: "美股盘后",
  closed: "美股休市",
};

export async function checkPriceAnchor(
  onChainPrice: number,
  ticker: string,
  tokenType?: "single" | "etf" | "leveraged" | null,
  liquidityTier: "star" | "normal" | "niche" = "normal",
  quote?: StockQuoteMeta | null
): Promise<AnchorCheck> {
  const base = {
    onChainPrice,
    realStockPrice: null,
    deviationPct: null,
    session: "closed" as MarketSession,
    impliedGapPct: null,
    liquidityTier: null,
    deviationLabel: "无股价数据",
  };

  // Leveraged ETFs have independent NAVs - direct price comparison is meaningless
  if (tokenType === "leveraged") {
    return { ...base, status: "no_data", deviationLabel: "杠杆代币无直接锚定参照" };
  }

  const q = quote ?? (await fetchStockQuote(ticker));
  if (!q || q.price <= 0) {
    return { ...base, status: "no_data" };
  }

  const realPrice = q.price;
  const session = q.session;
  const deviation = ((onChainPrice - realPrice) / realPrice) * 100;
  const absDeviation = Math.abs(deviation);
  const rounded = Math.round(deviation * 100) / 100;
  const { minor, major } = TIER_THRESHOLDS[liquidityTier];

  // During off-hours, deviation reflects market expectation of the next open,
  // not a broken peg. Label it as drift instead of penalizing it.
  if (session !== "regular") {
    const status: AnchorCheck["status"] = absDeviation > minor ? "off_hours_drift" : "anchored";
    return {
      onChainPrice,
      realStockPrice: realPrice,
      deviationPct: rounded,
      status,
      session,
      impliedGapPct: rounded,
      liquidityTier,
      deviationLabel:
        absDeviation > minor
          ? `${SESSION_LABEL[session]}，价格漂移 ${rounded > 0 ? "+" : ""}${rounded}%（反映市场对开盘的预期，属正常现象）`
          : `${SESSION_LABEL[session]}，与收盘价基本一致`,
    };
  }

  // Regular session: real peg check with tier-aware thresholds
  let status: AnchorCheck["status"] = "anchored";
  if (absDeviation > major) status = "major_deviation";
  else if (absDeviation > minor) status = "minor_deviation";

  return {
    onChainPrice,
    realStockPrice: realPrice,
    deviationPct: rounded,
    status,
    session,
    impliedGapPct: null,
    liquidityTier,
    deviationLabel:
      status === "anchored"
        ? "锚定正常"
        : status === "minor_deviation"
          ? `轻微偏差 ${rounded > 0 ? "+" : ""}${rounded}%`
          : `严重偏离 ${rounded > 0 ? "+" : ""}${rounded}%`,
  };
}

/**
 * Compute predictive signals for a stock token from the underlying quote.
 * `penetrationPct` = token circulating supply / underlying shares outstanding * 100.
 */
export function computeStockSignals(
  quote: StockQuoteMeta,
  tokenPrice: number,
  penetrationPct: number | null
): StockSignals {
  const { price, previousClose, fiftyTwoWeekHigh, fiftyTwoWeekLow, session } = quote;

  // 52-week position
  let position52w: number | null = null;
  let distanceToHighPct: number | null = null;
  let distanceToLowPct: number | null = null;
  if (fiftyTwoWeekHigh && fiftyTwoWeekLow && fiftyTwoWeekHigh > fiftyTwoWeekLow) {
    position52w = Math.round(((price - fiftyTwoWeekLow) / (fiftyTwoWeekHigh - fiftyTwoWeekLow)) * 100);
    position52w = Math.max(0, Math.min(100, position52w));
    distanceToHighPct = Math.round(((fiftyTwoWeekHigh - price) / fiftyTwoWeekHigh) * 10000) / 100;
    distanceToLowPct = Math.round(((price - fiftyTwoWeekLow) / fiftyTwoWeekLow) * 10000) / 100;
  }

  // Day change
  let dayChangePct: number | null = null;
  if (previousClose && previousClose > 0) {
    dayChangePct = Math.round(((price - previousClose) / previousClose) * 10000) / 100;
  }

  // Off-hours gap expectation (token price vs last real close)
  let gapExpectation: StockSignals["gapExpectation"] = null;
  if (session !== "regular" && tokenPrice > 0 && price > 0) {
    const gap = Math.round(((tokenPrice - price) / price) * 10000) / 100;
    gapExpectation = {
      direction: gap > 0.3 ? "up" : gap < -0.3 ? "down" : "flat",
      pct: gap,
    };
  }

  // 24/7 sentiment from premium/discount
  const premium = price > 0 ? ((tokenPrice - price) / price) * 100 : 0;
  const sentiment: StockSignals["sentiment"] =
    premium > 0.5 ? "bullish" : premium < -0.5 ? "bearish" : "neutral";

  // Penetration tier
  let penetrationTier: StockSignals["penetrationTier"] = null;
  if (penetrationPct != null) {
    penetrationTier = penetrationPct >= 1 ? "deep" : penetrationPct >= 0.1 ? "normal" : "niche";
  }

  return {
    position52w,
    distanceToHighPct,
    distanceToLowPct,
    gapExpectation,
    sentiment,
    dayChangePct,
    penetrationPct: penetrationPct != null ? Math.round(penetrationPct * 10000) / 10000 : null,
    penetrationTier,
  };
}

/** Map a penetration tier to a liquidity tier for anchor thresholds */
export function penetrationToLiquidityTier(
  tier: "deep" | "normal" | "niche" | null
): "star" | "normal" | "niche" {
  if (tier === "deep") return "star";
  if (tier === "niche") return "niche";
  return "normal";
}

/**
 * Fetch recent/upcoming dividend & split events from Yahoo (free, no key).
 * Used to flag price jumps that are corporate actions, not de-pegs.
 * Returns actions within a +-14 day window of today.
 */
export async function fetchCorporateActions(ticker: string): Promise<CorporateAction[]> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=1y&events=div,split`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const events = data?.chart?.result?.[0]?.events || {};
    const now = Date.now();
    const windowMs = 14 * 24 * 3600_000;
    const actions: CorporateAction[] = [];

    const toDays = (sec: number) => Math.round((sec * 1000 - now) / (24 * 3600_000));
    const fmt = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

    for (const d of Object.values(events.dividends || {}) as Array<{ amount: number; date: number }>) {
      const days = toDays(d.date);
      if (Math.abs(days * 24 * 3600_000) <= windowMs) {
        actions.push({ type: "dividend", date: fmt(d.date), detail: `每股 $${d.amount}`, daysFromNow: days });
      }
    }
    for (const s of Object.values(events.splits || {}) as Array<{ numerator: number; denominator: number; date: number; splitRatio?: string }>) {
      const days = toDays(s.date);
      if (Math.abs(days * 24 * 3600_000) <= windowMs) {
        const ratio = s.splitRatio || `${s.numerator}:${s.denominator}`;
        actions.push({ type: "split", date: fmt(s.date), detail: `拆股 ${ratio}`, daysFromNow: days });
      }
    }

    return actions.sort((a, b) => Math.abs(a.daysFromNow) - Math.abs(b.daysFromNow));
  } catch {
    return [];
  }
}
