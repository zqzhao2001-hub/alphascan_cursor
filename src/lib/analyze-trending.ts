/**
 * Trending (hot-coin) analysis. Distinct from 打新 hazard scanning: hot coins
 * are less manipulated, so we score "热度真实性 + 趋势阶段 + 资金结构", not just
 * rug risk. Produces a traffic-light verdict + factor breakdown for AI narration
 * and 7-day price backtesting.
 *
 * Data: DexScreener (multi-window price/vol/txns) + CoinGecko (social, CEX
 * coverage, ATH position, mcap/fdv).
 */

import {
  calibratedScore as computeCalibratedScore,
  type TrendingFeatures,
} from "./trending-features";
import { loadModel } from "./trending-calibration";

export interface TrendingFactor {
  key: "authenticity" | "trend_stage" | "capital_structure" | "risk_floor";
  label: string;
  score: number; // 0-100
  weight: number; // 0-1
  detail: string;
  impact: string; // plain-language "so what"
}

export interface TrendingAnalysis {
  symbol: string;
  name: string;
  chain: string;
  address: string;
  price: number | null;
  // Multi-window momentum
  change5m: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  athChangePct: number | null; // distance to ATH (negative = below ATH)
  // Structure
  marketCap: number | null;
  fdv: number | null;
  liquidity: number | null;
  volume24h: number | null;
  // Social / CEX
  exchangeCount: number | null;
  onBinance: boolean;
  onCoinbase: boolean;
  twitterFollowers: number | null;
  telegramUsers: number | null;
  // Verdict
  factors: TrendingFactor[];
  authenticityScore: number; // 0-100 composite (hand-tuned)
  /** Data-driven calibrated success probability 0-100 (primary signal). */
  calibratedScore: number;
  /** Raw numeric feature snapshot for calibration training. */
  features: TrendingFeatures;
  verdict: "red" | "yellow" | "green";
  stageLabel: string; // e.g. "启动初期" / "追高接盘区"
  summary: string;
}

const DEX_BASE = "https://api.dexscreener.com";
const CG_BASE = "https://api.coingecko.com/api/v3";

function cgHeaders() {
  const h: Record<string, string> = { accept: "application/json" };
  const key = process.env.COINGECKO_API_KEY;
  if (key) h["x-cg-demo-api-key"] = key;
  return h;
}

interface DexData {
  price: number | null;
  change5m: number | null;
  change1h: number | null;
  change24h: number | null;
  liquidity: number | null;
  volume24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  marketCap: number | null;
  fdv: number | null;
  symbol: string;
  name: string;
}

async function fetchDexData(address: string): Promise<DexData | null> {
  try {
    const res = await fetch(`${DEX_BASE}/latest/dex/tokens/${address}`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const pairs = json?.pairs || [];
    if (pairs.length === 0) return null;
    const p = pairs.sort(
      (a: { liquidity?: { usd?: number } }, b: { liquidity?: { usd?: number } }) =>
        (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0)
    )[0];
    return {
      price: parseFloat(p.priceUsd) || null,
      change5m: p.priceChange?.m5 ?? null,
      change1h: p.priceChange?.h1 ?? null,
      change24h: p.priceChange?.h24 ?? null,
      liquidity: p.liquidity?.usd ?? null,
      volume24h: p.volume?.h24 ?? null,
      buys24h: p.txns?.h24?.buys ?? null,
      sells24h: p.txns?.h24?.sells ?? null,
      marketCap: p.marketCap ?? null,
      fdv: p.fdv ?? null,
      symbol: p.baseToken?.symbol || "",
      name: p.baseToken?.name || "",
    };
  } catch {
    return null;
  }
}

interface CgData {
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  athChangePct: number | null;
  marketCap: number | null;
  fdv: number | null;
  exchangeCount: number;
  onBinance: boolean;
  onCoinbase: boolean;
  twitterFollowers: number | null;
  telegramUsers: number | null;
}

async function fetchCgData(cgId: string): Promise<CgData | null> {
  try {
    const url = `${CG_BASE}/coins/${cgId}?localization=false&tickers=true&market_data=true&community_data=true&developer_data=false&sparkline=false`;
    const res = await fetch(url, { headers: cgHeaders() });
    if (!res.ok) return null;
    const d = await res.json();
    const md = d.market_data || {};
    const cd = d.community_data || {};
    const tickers: Array<{ market?: { name?: string } }> = d.tickers || [];
    const exchanges = new Set(tickers.map((t) => t.market?.name).filter(Boolean));
    return {
      change24h: md.price_change_percentage_24h ?? null,
      change7d: md.price_change_percentage_7d ?? null,
      change30d: md.price_change_percentage_30d ?? null,
      athChangePct: md.ath_change_percentage?.usd ?? null,
      marketCap: md.market_cap?.usd ?? null,
      fdv: md.fully_diluted_valuation?.usd ?? null,
      exchangeCount: exchanges.size,
      onBinance: [...exchanges].some((e) => /binance/i.test(e as string)),
      onCoinbase: [...exchanges].some((e) => /coinbase/i.test(e as string)),
      twitterFollowers: cd.twitter_followers ?? null,
      telegramUsers: cd.telegram_channel_user_count ?? null,
    };
  } catch {
    return null;
  }
}
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

/** Factor 1: authenticity — is the pump backed by real volume/orders/liquidity? */
function scoreAuthenticity(dex: DexData | null): TrendingFactor {
  let score = 50;
  const notes: string[] = [];
  if (dex) {
    if (dex.volume24h != null && dex.liquidity && dex.liquidity > 0) {
      const turnover = dex.volume24h / dex.liquidity;
      if (turnover > 0.5 && turnover < 20) {
        score += 20;
        notes.push(`量/流动性周转 ${turnover.toFixed(1)}x，属健康区间`);
      } else if (turnover >= 20) {
        score -= 15;
        notes.push(`量/流动性周转 ${turnover.toFixed(1)}x 异常高，疑似对倒`);
      } else {
        score -= 10;
        notes.push(`量/流动性周转仅 ${turnover.toFixed(2)}x，热度虚`);
      }
    }
    if (dex.buys24h != null && dex.sells24h != null && dex.sells24h > 0) {
      const ratio = dex.buys24h / dex.sells24h;
      if (ratio > 1.1 && ratio < 3) {
        score += 15;
        notes.push(`买卖笔数比 ${ratio.toFixed(2)}，买盘占优且不极端`);
      } else if (ratio >= 3) {
        score -= 10;
        notes.push(`买单是卖单的 ${ratio.toFixed(1)} 倍，异常，警惕拉盘`);
      }
    }
  } else {
    notes.push("无 DEX 量价数据");
  }
  return {
    key: "authenticity",
    label: "热度真实性",
    score: clamp(score),
    weight: 0.4,
    detail: notes.join("；") || "数据不足",
    impact:
      score >= 60
        ? "上涨有真实成交和资金支撑，不是单纯拉盘"
        : "价格在动但成交/资金没跟上，热度可能是虚的，追进去容易接盘",
  };
}

/** Factor 2: trend stage — where in the run are we (early vs chasing top)? */
function scoreTrendStage(dex: DexData | null, cg: CgData | null): TrendingFactor {
  let score = 50;
  let stage = "趋势不明";
  const ath = cg?.athChangePct ?? null;
  const c24 = dex?.change24h ?? cg?.change24h ?? null;
  const c5m = dex?.change5m ?? null;
  const notes: string[] = [];

  if (ath != null) {
    if (ath < -60) {
      score += 20;
      stage = "远离历史高点（低位）";
      notes.push(`距 ATH 还有 ${Math.abs(ath).toFixed(0)}% 空间`);
    } else if (ath > -15) {
      score -= 20;
      stage = "逼近历史高点（追高区）";
      notes.push(`已到 ATH 的 ${(100 + ath).toFixed(0)}%，接盘风险高`);
    }
  }
  if (c24 != null && c5m != null) {
    if (c24 > 20 && c5m < 0) {
      score -= 10;
      if (stage === "趋势不明") stage = "日内大涨后滞涨";
      notes.push("24h 大涨但 5min 已回落，短线动能衰减");
    } else if (c24 > 5 && c5m > 0) {
      score += 5;
      notes.push("多窗口同向上行，动能延续");
    }
  }
  return {
    key: "trend_stage",
    label: "趋势阶段",
    score: clamp(score),
    weight: 0.25,
    detail: notes.join("；") || "数据不足",
    impact:
      score >= 55
        ? "位置偏早期或中段，风险回报比相对合理"
        : "已在高位或动能衰减，现在进场性价比低",
  };
}

/** Factor 3: capital structure — unlock overhang & liquidity depth. */
function scoreCapitalStructure(dex: DexData | null, cg: CgData | null): TrendingFactor {
  let score = 60;
  const notes: string[] = [];
  const mc = cg?.marketCap ?? dex?.marketCap ?? null;
  const fdv = cg?.fdv ?? dex?.fdv ?? null;
  if (mc && fdv && mc > 0) {
    const ratio = mc / fdv;
    if (ratio < 0.3) {
      score -= 20;
      notes.push(`流通仅占 FDV 的 ${(ratio * 100).toFixed(0)}%，未来解锁抛压大`);
    } else if (ratio > 0.7) {
      score += 15;
      notes.push(`流通/FDV 达 ${(ratio * 100).toFixed(0)}%，解锁抛压小`);
    }
  }
  if (dex?.liquidity != null && mc) {
    const liqRatio = dex.liquidity / mc;
    if (liqRatio < 0.02) {
      score -= 15;
      notes.push(`流动性仅占市值 ${(liqRatio * 100).toFixed(1)}%，扛不住大额抛售`);
    } else if (liqRatio > 0.08) {
      score += 10;
      notes.push("流动性相对市值充足");
    }
  }
  return {
    key: "capital_structure",
    label: "资金结构",
    score: clamp(score),
    weight: 0.2,
    detail: notes.join("；") || "数据不足",
    impact:
      score >= 55
        ? "解锁抛压和流动性结构较健康"
        : "存在解锁抛压或流动性偏薄，价格容易被砸",
  };
}

/** Factor 4: risk floor — CEX coverage + social presence as legitimacy proxy. */
function scoreRiskFloor(cg: CgData | null): TrendingFactor {
  let score = 40;
  const notes: string[] = [];
  if (cg) {
    if (cg.onBinance) {
      score += 30;
      notes.push("已上币安（最强背书）");
    } else if (cg.exchangeCount >= 5) {
      score += 15;
      notes.push(`覆盖 ${cg.exchangeCount} 家交易所`);
    } else if (cg.exchangeCount > 0) {
      notes.push(`仅 ${cg.exchangeCount} 家交易所覆盖`);
    }
    if (cg.onCoinbase) {
      score += 10;
      notes.push("已上 Coinbase");
    }
    const social = (cg.twitterFollowers ?? 0) + (cg.telegramUsers ?? 0);
    if (social > 50000) {
      score += 15;
      notes.push("社群规模大");
    } else if (social > 5000) {
      score += 8;
    }
  } else {
    notes.push("无社交/上币数据");
  }
  return {
    key: "risk_floor",
    label: "背书与风险底线",
    score: clamp(score),
    weight: 0.15,
    detail: notes.join("；") || "数据不足",
    impact:
      score >= 55
        ? "有主流交易所或社群背书，跑路风险相对低"
        : "缺乏交易所/社群背书，需警惕小众盘风险",
  };
}

export async function analyzeTrending(input: {
  chain: string;
  address: string;
  symbol: string;
  name: string;
  cgId?: string;
}): Promise<TrendingAnalysis> {
  const [dex, cg] = await Promise.all([
    fetchDexData(input.address),
    input.cgId ? fetchCgData(input.cgId) : Promise.resolve(null),
  ]);

  const factors = [
    scoreAuthenticity(dex),
    scoreTrendStage(dex, cg),
    scoreCapitalStructure(dex, cg),
    scoreRiskFloor(cg),
  ];
  const composite = Math.round(factors.reduce((sum, f) => sum + f.score * f.weight, 0));

  const mc = cg?.marketCap ?? dex?.marketCap ?? null;
  const fdv = cg?.fdv ?? dex?.fdv ?? null;
  const stageLabel = factors[1].detail.includes("追高")
    ? "追高接盘区"
    : factors[1].detail.includes("低位")
    ? "启动初期/低位"
    : "趋势中段";

  const model = await loadModel();
  const features: TrendingFeatures = {
    schemaVersion: 2,
    turnover:
      dex?.volume24h != null && dex.liquidity && dex.liquidity > 0
        ? dex.volume24h / dex.liquidity
        : null,
    buySellRatio:
      dex?.buys24h != null && dex?.sells24h != null && dex.sells24h > 0
        ? dex.buys24h / dex.sells24h
        : null,
    athChangePct: cg?.athChangePct ?? null,
    change5m: dex?.change5m ?? null,
    change1h: dex?.change1h ?? null,
    change24h: dex?.change24h ?? cg?.change24h ?? null,
    mcFdvRatio: mc && fdv && fdv > 0 ? mc / fdv : null,
    liqToMc: dex?.liquidity != null && mc && mc > 0 ? dex.liquidity / mc : null,
    liquidity: dex?.liquidity ?? null,
    exchangeCount: cg?.exchangeCount ?? null,
    onBinance: cg?.onBinance ?? false,
    onCoinbase: cg?.onCoinbase ?? false,
    socialSize: (cg?.twitterFollowers ?? 0) + (cg?.telegramUsers ?? 0) || null,
    price: dex?.price ?? null,
    volume24h: dex?.volume24h ?? null,
    marketCap: mc,
    fdv,
    buys24h: dex?.buys24h ?? null,
    sells24h: dex?.sells24h ?? null,
    change7d: cg?.change7d ?? null,
    change30d: cg?.change30d ?? null,
    twitterFollowers: cg?.twitterFollowers ?? null,
    telegramUsers: cg?.telegramUsers ?? null,
    authenticityScore: composite,
    factorAuthenticity: factors[0].score,
    factorTrendStage: factors[1].score,
    factorCapital: factors[2].score,
    factorRiskFloor: factors[3].score,
    stageLabel,
    source: null,
    cgId: input.cgId ?? null,
    modelHorizon: model.horizon,
    modelSamples: model.samples,
    modelTrainedAt: model.trainedAt,
  };
  const calibrated = computeCalibratedScore(features, model);

  // Verdict now driven by the calibrated probability (data-driven), not the
  // hand-tuned composite. Bands chosen so green means measured upside.
  const verdict = calibrated >= 60 ? "green" : calibrated >= 40 ? "yellow" : "red";

  return {
    symbol: dex?.symbol || input.symbol,
    name: dex?.name || input.name,
    chain: input.chain,
    address: input.address,
    price: dex?.price ?? null,
    change5m: dex?.change5m ?? null,
    change1h: dex?.change1h ?? null,
    change24h: dex?.change24h ?? cg?.change24h ?? null,
    change7d: cg?.change7d ?? null,
    change30d: cg?.change30d ?? null,
    athChangePct: cg?.athChangePct ?? null,
    marketCap: cg?.marketCap ?? dex?.marketCap ?? null,
    fdv: cg?.fdv ?? dex?.fdv ?? null,
    liquidity: dex?.liquidity ?? null,
    volume24h: dex?.volume24h ?? null,
    exchangeCount: cg?.exchangeCount ?? null,
    onBinance: cg?.onBinance ?? false,
    onCoinbase: cg?.onCoinbase ?? false,
    twitterFollowers: cg?.twitterFollowers ?? null,
    telegramUsers: cg?.telegramUsers ?? null,
    factors,
    authenticityScore: composite,
    calibratedScore: calibrated,
    features,
    verdict,
    stageLabel,
    summary: `${input.symbol} 校准胜率 ${calibrated}/100（${verdict === "green" ? "偏健康" : verdict === "yellow" ? "中性偏谨慎" : "存疑"}），热度真实性 ${composite}/100，当前处于${stageLabel}。`,
  };
}
