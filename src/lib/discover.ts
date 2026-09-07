import { fetchGmgnTrending, fetchGmgnTrenches, type GmgnTrenchToken } from "./gmgn";

/**
 * Discovery layer: gathers candidate tokens for the daily job from multiple
 * sources, dedupes, and tags each with where it came from. Two pools:
 *   - trending: hot coins (CoinGecko + CMC + GMGN rank)
 *   - newlisting: GMGN trenches `completed` only, scored then capped;
 *     bucketed by age (d1 / d3 / d7) using on-chain creation time.
 */

export type DiscoverSource = "coingecko" | "cmc" | "gmgn" | "dexscreener" | "birdeye";

export interface DiscoveredToken {
  chain: string; // internal chain name (solana/ethereum/bsc/base/robinhood)
  address: string | null;
  symbol: string;
  name: string;
  source: DiscoverSource;
  cgId?: string; // CoinGecko id when known (for social/CEX enrichment)
  createdTimestamp?: number | null; // seconds, for age bucketing (newlisting)
  liquidity?: number | null;
}

export interface NewToken extends DiscoveredToken {
  ageTier: "d1" | "d3" | "d7";
  volume?: number | null;
  swaps?: number | null;
  priceChangePercent?: number | null;
  holderCount?: number | null;
  /** Comprehensive discovery score 0–100 (higher = prefer for analysis). */
  discoverScore?: number;
}

const CG_BASE = "https://api.coingecko.com/api/v3";
const CMC_BASE = "https://pro-api.coinmarketcap.com/v1";

function cgHeaders() {
  const h: Record<string, string> = { accept: "application/json" };
  const key = process.env.COINGECKO_API_KEY;
  if (key) h["x-cg-demo-api-key"] = key;
  return h;
}

// GMGN slug -> internal chain name.
const GMGN_TO_INTERNAL: Record<string, string> = {
  sol: "solana",
  eth: "ethereum",
  bsc: "bsc",
  base: "base",
  robinhood: "robinhood",
};

// CoinGecko platform name -> our internal chain name (only chains we analyze).
const CG_PLATFORM_TO_CHAIN: Record<string, string> = {
  solana: "solana",
  ethereum: "ethereum",
  "binance-smart-chain": "bsc",
  base: "base",
};

interface CgTrendingItem {
  item: {
    id: string;
    name: string;
    symbol: string;
    market_cap_rank: number | null;
  };
}

/** Resolve a CoinGecko coin id to a contract address on a supported chain. */
async function resolveCgAddress(
  cgId: string
): Promise<{ chain: string; address: string } | null> {
  try {
    const url = `${CG_BASE}/coins/${cgId}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`;
    const res = await fetch(url, { headers: cgHeaders() });
    if (!res.ok) return null;
    const json = await res.json();
    const platforms: Record<string, string> = json?.platforms || {};
    for (const [plat, addr] of Object.entries(platforms)) {
      const chain = CG_PLATFORM_TO_CHAIN[plat];
      if (chain && addr && addr.length > 6) return { chain, address: addr };
    }
    return null;
  } catch {
    return null;
  }
}

async function discoverCoinGeckoTrending(): Promise<DiscoveredToken[]> {
  try {
    const res = await fetch(`${CG_BASE}/search/trending`, { headers: cgHeaders() });
    if (!res.ok) return [];
    const json = await res.json();
    const coins: CgTrendingItem[] = json?.coins || [];
    const out: DiscoveredToken[] = [];
    for (const c of coins) {
      const it = c.item;
      const resolved = await resolveCgAddress(it.id);
      if (!resolved) continue; // needs an on-chain address to analyze
      out.push({
        chain: resolved.chain,
        address: resolved.address,
        symbol: it.symbol?.toUpperCase() || "",
        name: it.name || "",
        source: "coingecko",
        cgId: it.id,
      });
    }
    return out;
  } catch {
    return [];
  }
}

interface CmcTrendingItem {
  symbol: string;
  name: string;
  platform: { name?: string; token_address?: string } | null;
}

async function discoverCmcTrending(): Promise<DiscoveredToken[]> {
  const key = process.env.CMC_API_KEY;
  if (!key) return [];
  try {
    const res = await fetch(`${CMC_BASE}/cryptocurrency/trending/latest?limit=20`, {
      headers: { "X-CMC_PRO_API_KEY": key, accept: "application/json" },
    });
    if (!res.ok) return [];
    const json = await res.json();
    const list: CmcTrendingItem[] = json?.data || [];
    const out: DiscoveredToken[] = [];
    for (const t of list) {
      const plat = t.platform?.name?.toLowerCase();
      const chain = plat ? CG_PLATFORM_TO_CHAIN[plat] || (plat === "bnb smart chain" ? "bsc" : "") : "";
      if (!chain || !t.platform?.token_address) continue;
      out.push({
        chain,
        address: t.platform.token_address,
        symbol: t.symbol?.toUpperCase() || "",
        name: t.name || "",
        source: "cmc",
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function discoverGmgnTrending(chains: string[]): Promise<DiscoveredToken[]> {
  const out: DiscoveredToken[] = [];
  for (const chain of chains) {
    const rows = await fetchGmgnTrending(chain, "1h");
    for (const r of rows) {
      if (!r.address) continue;
      out.push({
        chain: GMGN_TO_INTERNAL[r.chain] || chain,
        address: r.address,
        symbol: r.symbol?.toUpperCase() || "",
        name: r.name || "",
        source: "gmgn",
        liquidity: r.liquidity,
      });
    }
  }
  return out;
}

/**
 * Aggregate the hot-coin (trending) pool from CoinGecko + CMC + GMGN, dedupe,
 * and cap. GMGN chains default to the majors where memecoins concentrate.
 */
export async function discoverTrending(limit = 15): Promise<DiscoveredToken[]> {
  const [cg, cmc, gmgn] = await Promise.all([
    discoverCoinGeckoTrending(),
    discoverCmcTrending(),
    discoverGmgnTrending(["solana", "base"]),
  ]);
  // Priority order: CoinGecko + CMC (broad market) first, then GMGN (on-chain).
  return dedupeTokens([...cg, ...cmc, ...gmgn]).slice(0, limit);
}
// [NEW]
const DAY_MS = 86400_000;
/** Drop dead / dust pools before scoring. */
const MIN_LIQUIDITY_USD = 5000;

function ageTierFromTimestamp(createdSec: number | null | undefined): NewToken["ageTier"] | null {
  if (!createdSec) return null;
  const ageMs = Date.now() - createdSec * 1000;
  if (ageMs < 0) return null;
  if (ageMs <= DAY_MS) return "d1";
  if (ageMs <= 3 * DAY_MS) return "d3";
  if (ageMs <= 7 * DAY_MS) return "d7";
  return null; // older than 7d — not a "new" listing
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/** Pool size 35%: log liquidity from $5k → $500k. */
function scorePoolSize(liq: number): number {
  const log = Math.log10(Math.max(liq, 1));
  return clamp01((log - Math.log10(MIN_LIQUIDITY_USD)) / 2);
}

/**
 * Activity 25%: turnover (vol/liq) + swap count.
 * Sweet spot turnover ~0.3–5; extreme wash trading downweighted.
 */
function scoreActivity(volume: number | null, swaps: number | null, liq: number): number {
  const turnover = volume != null && liq > 0 ? volume / liq : 0;
  let tScore: number;
  if (turnover <= 0) tScore = 0;
  else if (turnover < 0.3) tScore = clamp01(turnover / 0.3) * 0.65;
  else if (turnover <= 5) tScore = 1;
  else tScore = clamp01(1 - (turnover - 5) / 25);

  const sScore =
    swaps != null && swaps > 0 ? clamp01(Math.log10(swaps + 1) / 3) : volume != null ? 0.35 : 0;
  return 0.65 * tScore + 0.35 * sScore;
}

/**
 * Pool growth proxy 20%: no historical liq series at discovery time, so use
 * turnover + age freshness as a stand-in for "池子在动".
 */
function scoreGrowthProxy(
  volume: number | null,
  liq: number,
  ageTier: NewToken["ageTier"]
): number {
  const turnover = volume != null && liq > 0 ? volume / liq : 0;
  const base = clamp01(Math.log10(turnover * 10 + 1) / 2);
  const ageBoost = ageTier === "d1" ? 0.15 : ageTier === "d3" ? 0.08 : 0;
  return clamp01(base + ageBoost);
}

/** Holders 10%: log scale, ~3k holders ≈ full score. */
function scoreHolders(n: number | null): number {
  if (n == null || n <= 0) return 0.35;
  return clamp01(Math.log10(n + 1) / 3.5);
}

/** Momentum 10%: mild pump preferred; extreme pump/dump penalized. */
function scoreMomentum(pct: number | null): number {
  if (pct == null) return 0.5;
  if (pct < -50) return 0.1;
  if (pct < -20) return 0.3;
  if (pct > 200) return 0.2;
  if (pct > 100) return 0.4;
  if (pct >= 5 && pct <= 80) return 1;
  if (pct >= 0) return 0.7;
  return 0.45;
}

/** Weighted 0–100 discovery score. */
export function scoreNewListingCandidate(t: {
  liquidity?: number | null;
  volume?: number | null;
  swaps?: number | null;
  holderCount?: number | null;
  priceChangePercent?: number | null;
  ageTier: NewToken["ageTier"];
}): number {
  const liq = t.liquidity ?? 0;
  if (liq < MIN_LIQUIDITY_USD) return 0;
  const s =
    0.35 * scorePoolSize(liq) +
    0.25 * scoreActivity(t.volume ?? null, t.swaps ?? null, liq) +
    0.2 * scoreGrowthProxy(t.volume ?? null, liq, t.ageTier) +
    0.1 * scoreHolders(t.holderCount ?? null) +
    0.1 * scoreMomentum(t.priceChangePercent ?? null);
  return Math.round(s * 1000) / 10; // one decimal
}

function trenchToNewToken(r: GmgnTrenchToken, fallbackChain: string): NewToken | null {
  const tier = ageTierFromTimestamp(r.createdTimestamp);
  if (!tier || !r.address) return null;
  const liq = r.liquidity ?? 0;
  if (liq < MIN_LIQUIDITY_USD) return null;
  const token: NewToken = {
    chain: GMGN_TO_INTERNAL[r.chain] || fallbackChain,
    address: r.address,
    symbol: r.symbol?.toUpperCase() || "",
    name: r.name || "",
    source: "gmgn",
    createdTimestamp: r.createdTimestamp,
    liquidity: r.liquidity,
    volume: r.volume,
    swaps: r.swaps,
    priceChangePercent: r.priceChangePercent,
    holderCount: r.holderCount,
    ageTier: tier,
  };
  token.discoverScore = scoreNewListingCandidate(token);
  return token;
}

async function discoverGmgnNew(chains: string[]): Promise<NewToken[]> {
  const out: NewToken[] = [];
  for (const chain of chains) {
    const rows = await fetchGmgnTrenches(chain, 60);
    for (const r of rows) {
      const t = trenchToNewToken(r, chain);
      if (t) out.push(t);
    }
  }
  return out;
}

/**
 * 打新池：仅 GMGN trenches `completed`。
 * 流程：拉候选 → 硬过滤 → 综合分排序 → 去重 → 取前 N。
 * （daily-job 还会再做 24h 已分析去重。）
 */
export async function discoverNewListings(limit = 30): Promise<NewToken[]> {
  const gmgn = await discoverGmgnNew(["solana", "base", "bsc", "robinhood"]);
  gmgn.sort((a, b) => (b.discoverScore ?? 0) - (a.discoverScore ?? 0));
  return dedupeTokens(gmgn).slice(0, limit);
}
/** Dedupe by chain:address (case-insensitive), keeping first occurrence. */
function dedupeTokens<T extends DiscoveredToken>(tokens: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const t of tokens) {
    if (!t.address) continue;
    const key = `${t.chain}:${t.address.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}
