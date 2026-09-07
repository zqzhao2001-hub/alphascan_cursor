/**
 * Blockscout Pro API — multi-chain, one key. Primary use: Robinhood Chain
 * (id 4663), which the mainstream sources (GoPlus / DexScreener / CoinGecko)
 * don't index yet. Provides degraded on-chain risk data: supply, holder count,
 * top-holder concentration, contract verification.
 */
const BASE = "https://api.blockscout.com";

// Our internal chain name -> Blockscout numeric chain id.
export const BLOCKSCOUT_CHAIN_ID: Record<string, number> = {
  ethereum: 1,
  base: 8453,
  robinhood: 4663,
};

function getKey(): string {
  return process.env.BLOCKSCOUT_API_KEY || "";
}

export interface BlockscoutToken {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: number | null;
  holdersCount: number | null;
  circulatingMarketCap: number | null;
  exchangeRate: number | null; // USD price
  iconUrl: string | null;
  isVerifiedContract: boolean | null;
}

export interface BlockscoutHolderRisk {
  topHolderRate: number | null; // top-1 holder share (0-1)
  top10HolderRate: number | null; // sum of top-10 share (0-1)
  holdersSampled: number;
  contractHoldersInTop: number; // how many of top holders are contracts (pools/locks)
}

interface RawTokenInfo {
  address_hash?: string;
  name?: string;
  symbol?: string;
  decimals?: string;
  total_supply?: string;
  holders_count?: string;
  circulating_market_cap?: string;
  exchange_rate?: string;
  icon_url?: string;
}

async function bsRequest<T>(chainId: number, path: string, query: Record<string, string> = {}): Promise<T | null> {
  const key = getKey();
  if (!key) return null;
  const q = new URLSearchParams({ ...query, apikey: key });
  try {
    const res = await fetch(`${BASE}/${chainId}/api/v2${path}?${q.toString()}`, {
      headers: { "User-Agent": "alphascan/1.0" },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (e) {
    console.warn(`[blockscout] ${path} failed`, e);
    return null;
  }
}

const parseNum = (s: string | undefined | null): number | null => {
  if (s == null) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
};

export async function fetchBlockscoutToken(
  chain: string,
  address: string
): Promise<BlockscoutToken | null> {
  const chainId = BLOCKSCOUT_CHAIN_ID[chain];
  if (!chainId) return null;
  const t = await bsRequest<RawTokenInfo & { address?: { is_verified?: boolean } }>(
    chainId,
    `/tokens/${address}`
  );
  if (!t) return null;
  const decimals = parseInt(t.decimals || "18", 10);
  const rawSupply = parseNum(t.total_supply);
  return {
    address: t.address_hash || address,
    name: t.name || "",
    symbol: t.symbol || "",
    decimals,
    totalSupply: rawSupply != null ? rawSupply / Math.pow(10, decimals) : null,
    holdersCount: parseNum(t.holders_count) != null ? Math.round(parseNum(t.holders_count)!) : null,
    circulatingMarketCap: parseNum(t.circulating_market_cap),
    exchangeRate: parseNum(t.exchange_rate),
    iconUrl: t.icon_url || null,
    isVerifiedContract: null,
  };
}

interface RawHolder {
  value?: string;
  address?: { is_contract?: boolean };
}

/** Top-holder concentration from the holders list (up to 50 rows). */
export async function fetchBlockscoutHolderRisk(
  chain: string,
  address: string,
  totalSupplyRaw?: number
): Promise<BlockscoutHolderRisk | null> {
  const chainId = BLOCKSCOUT_CHAIN_ID[chain];
  if (!chainId) return null;
  const data = await bsRequest<{ items?: RawHolder[] }>(chainId, `/tokens/${address}/holders`);
  const items = data?.items ?? [];
  if (items.length === 0) return null;

  const values = items.map((h) => parseNum(h.value) ?? 0);
  // Denominator: prefer known total supply; else sum of sampled holders.
  const denom = totalSupplyRaw && totalSupplyRaw > 0 ? totalSupplyRaw : values.reduce((a, b) => a + b, 0);
  if (denom <= 0) return null;

  const top1 = values[0] ?? 0;
  const top10 = values.slice(0, 10).reduce((a, b) => a + b, 0);
  const contractHoldersInTop = items.slice(0, 10).filter((h) => h.address?.is_contract).length;

  return {
    topHolderRate: top1 / denom,
    top10HolderRate: top10 / denom,
    holdersSampled: items.length,
    contractHoldersInTop,
  };
}
