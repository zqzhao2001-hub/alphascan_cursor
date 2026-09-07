import crypto from "crypto";

/**
 * GMGN OpenAPI client (read-only "exist auth": X-APIKEY header + timestamp +
 * client_id query params, no signature). Base host verified against gmgn-cli.
 *
 * Rate limit: leaky-bucket rate=20/capacity=20; weighted per route. We serialize
 * calls with a small gap to stay well under the limit and never trigger a ban.
 */
const HOST = "https://openapi.gmgn.ai";

function getKey(): string {
  return process.env.GMGN_API_KEY || "";
}

// GMGN uses short chain slugs; map our internal chain names to theirs.
export const GMGN_CHAIN_MAP: Record<string, string> = {
  solana: "sol",
  sol: "sol",
  ethereum: "eth",
  eth: "eth",
  bsc: "bsc",
  base: "base",
  robinhood: "robinhood",
};

export interface GmgnRankToken {
  chain: string;
  address: string;
  symbol: string;
  name: string;
  price: number | null;
  volume: number | null;
  swaps: number | null;
  liquidity: number | null;
  marketCap: number | null;
  priceChangePercent: number | null;
  holderCount: number | null;
}

export interface GmgnTrenchToken {
  chain: string;
  address: string;
  symbol: string;
  name: string;
  price: number | null;
  volume: number | null;
  swaps: number | null;
  liquidity: number | null;
  marketCap: number | null;
  priceChangePercent: number | null;
  createdTimestamp: number | null; // seconds
  holderCount: number | null;
  launchpad: string | null;
}

export interface GmgnSecurity {
  address: string;
  isHoneypot: boolean | null;
  buyTax: number | null;
  sellTax: number | null;
  renouncedMint: boolean | null;
  renouncedFreeze: boolean | null;
  top10HolderRate: number | null;
  devHoldingRate: number | null;
  ratTraderRate: number | null; // 老鼠仓占比 (rat_trader_amount_rate)
  bundlerRate: number | null; // 捆绑占比
  sniperCount: number | null;
  rugRatio: number | null;
  smartDegenCount: number | null; // 聪明钱数量
  isWashTrading: boolean | null; // 疑似对倒
  socials: { twitter: string | null; telegram: string | null; website: string | null };
}

// Raw GMGN token row (partial — only the fields we consume).
interface GmgnRawToken {
  chain?: string;
  address?: string;
  name?: string;
  symbol?: string;
  price?: number;
  price_change_percent?: number;
  price_change_percent5m?: number;
  price_change_percent1h?: number;
  volume?: number;
  liquidity?: number;
  market_cap?: number;
  swaps?: number;
  holder_count?: number;
  top_10_holder_rate?: number;
  dev_team_hold_rate?: number;
  rat_trader_amount_rate?: number;
  bundler_rate?: number;
  sniper_count?: number;
  rug_ratio?: number;
  smart_degen_count?: number;
  is_honeypot?: number | boolean;
  is_wash_trading?: number | boolean;
  buy_tax?: number;
  sell_tax?: number;
  renounced_mint?: number | boolean;
  renounced_freeze_account?: number | boolean;
  open_timestamp?: number;
  creation_timestamp?: number;
  created_timestamp?: number;
  launchpad?: string;
  twitter_username?: string;
  telegram?: string;
  website?: string;
}

let lastCallAt = 0;
const MIN_GAP_MS = 350; // ~3 rps, safely under the leaky-bucket limit

async function throttle() {
  const now = Date.now();
  const wait = lastCallAt + MIN_GAP_MS - now;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
}

interface GmgnResponse<T> {
  code: number;
  msg?: string;
  message?: string;
  data?: T;
}

async function gmgnRequest<T>(
  method: "GET" | "POST",
  subPath: string,
  query: Record<string, string | number> = {},
  body?: unknown
): Promise<T | null> {
  const key = getKey();
  if (!key) return null;
  await throttle();

  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) q.set(k, String(v));
  q.set("timestamp", String(Math.floor(Date.now() / 1000)));
  q.set("client_id", crypto.randomUUID());
  const url = `${HOST}${subPath}?${q.toString()}`;

  try {
    const res = await fetch(url, {
      method,
      headers: {
        "X-APIKEY": key,
        "Content-Type": "application/json",
        "User-Agent": "alphascan/1.0",
      },
      body: method === "POST" && body ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as GmgnResponse<GmgnResponse<T>>;
    if (json.code !== 0) {
      console.warn(`[gmgn] ${subPath} code=${json.code} ${json.msg || json.message || ""}`);
      return null;
    }
    // GMGN double-wraps: { code, data: { code, data: <actual> } }
    const inner = json.data;
    if (inner && typeof inner === "object" && "code" in inner) {
      if (inner.code !== 0) {
        console.warn(`[gmgn] ${subPath} inner code=${inner.code}`);
        return null;
      }
      return (inner.data as T) ?? null;
    }
    return (inner as unknown as T) ?? null;
  } catch (e) {
    console.warn(`[gmgn] ${subPath} failed`, e);
    return null;
  }
}
// [CORE]
const bool = (v: number | boolean | undefined): boolean | null =>
  v == null ? null : typeof v === "boolean" ? v : v === 1;
const num = (v: number | undefined): number | null => (v == null ? null : v);

function mapRankToken(t: GmgnRawToken): GmgnRankToken {
  return {
    chain: t.chain || "",
    address: t.address || "",
    symbol: t.symbol || "",
    name: t.name || "",
    price: num(t.price),
    volume: num(t.volume),
    swaps: num(t.swaps),
    liquidity: num(t.liquidity),
    marketCap: num(t.market_cap),
    priceChangePercent: num(t.price_change_percent),
    holderCount: num(t.holder_count),
  };
}

function mapTrenchToken(t: GmgnRawToken): GmgnTrenchToken {
  return {
    chain: t.chain || "",
    address: t.address || "",
    symbol: t.symbol || "",
    name: t.name || "",
    price: num(t.price),
    volume: num(t.volume),
    swaps: num(t.swaps),
    liquidity: num(t.liquidity),
    marketCap: num(t.market_cap),
    priceChangePercent: num(t.price_change_percent ?? t.price_change_percent1h),
    createdTimestamp: num(t.created_timestamp ?? t.open_timestamp ?? t.creation_timestamp),
    holderCount: num(t.holder_count),
    launchpad: t.launchpad || null,
  };
}

export function mapSecurity(t: GmgnRawToken): GmgnSecurity {
  return {
    address: t.address || "",
    isHoneypot: bool(t.is_honeypot),
    buyTax: num(t.buy_tax),
    sellTax: num(t.sell_tax),
    renouncedMint: bool(t.renounced_mint),
    renouncedFreeze: bool(t.renounced_freeze_account),
    top10HolderRate: num(t.top_10_holder_rate),
    devHoldingRate: num(t.dev_team_hold_rate),
    ratTraderRate: num(t.rat_trader_amount_rate),
    bundlerRate: num(t.bundler_rate),
    sniperCount: num(t.sniper_count),
    rugRatio: num(t.rug_ratio),
    smartDegenCount: num(t.smart_degen_count),
    isWashTrading: bool(t.is_wash_trading),
    socials: {
      twitter: t.twitter_username || null,
      telegram: t.telegram || null,
      website: t.website || null,
    },
  };
}

/** Full raw token row for a symbol from the trending rank (rich security data). */
export async function fetchGmgnRankRaw(
  chain: string,
  interval: "1m" | "5m" | "1h" | "6h" | "24h" = "1h"
): Promise<GmgnRawToken[]> {
  const gchain = GMGN_CHAIN_MAP[chain] || chain;
  const data = await gmgnRequest<{ rank: GmgnRawToken[] }>("GET", "/v1/market/rank", {
    chain: gchain,
    interval,
  });
  return data?.rank ?? [];
}

/** Trending tokens (mapped) for the hot-coin discovery pool. */
export async function fetchGmgnTrending(
  chain: string,
  interval: "1m" | "5m" | "1h" | "6h" | "24h" = "1h"
): Promise<GmgnRankToken[]> {
  const raw = await fetchGmgnRankRaw(chain, interval);
  return raw.map(mapRankToken);
}

/** New-token trenches: only `completed` (已打出池), skip new_creation / near_completion. */
export async function fetchGmgnTrenches(
  chain: string,
  limit = 50
): Promise<GmgnTrenchToken[]> {
  const gchain = GMGN_CHAIN_MAP[chain] || chain;
  const section = { filters: ["offchain", "onchain"], launchpad_platform_v2: true, limit };
  const body = {
    version: "v2",
    completed: { ...section },
  };
  const data = await gmgnRequest<Record<string, GmgnRawToken[] | { rank?: GmgnRawToken[] }>>(
    "POST",
    "/v1/trenches",
    { chain: gchain },
    body
  );
  if (!data) return [];
  const completed = data.completed;
  const rows = Array.isArray(completed) ? completed : completed?.rank;
  if (!Array.isArray(rows)) return [];
  return rows.map(mapTrenchToken);
}

/** Deep security/holder profile for a single token, mapped from the rank row. */
export async function fetchGmgnSecurity(
  chain: string,
  address: string
): Promise<GmgnSecurity | null> {
  const gchain = GMGN_CHAIN_MAP[chain] || chain;
  const data = await gmgnRequest<GmgnRawToken>("GET", "/v1/token/security", {
    chain: gchain,
    address,
  });
  return data ? mapSecurity(data) : null;
}
