export interface BirdeyeTrader {
  owner: string;
  trade: number;
  tradeBuy: number;
  tradeSell: number;
  volume: number;
  volumeBuy: number;
  volumeSell: number;
  volumeUsd?: number;
  volumeBuyUSD?: number;
  volumeSellUSD?: number;
  totalPnl?: number;
  unrealizedPnl?: number;
  realizedPnl?: number;
  tags?: string[];
}

export interface BirdeyeTopTradersResult {
  traders: BirdeyeTrader[];
  totalTraders: number;
  profitableCount: number;
  sniperCount: number;
  insiderCount: number;
  devCount: number;
  topPnl: number;
  avgPnl: number;
}

const BASE = "https://public-api.birdeye.so";

function getBirdeyeKey(): string {
  return process.env.BIRDEYE_API_KEY || "";
}

export interface BirdeyeOverview {
  holder: number;
  marketCap: number;
  liquidity: number;
  uniqueWallet24h?: number;
  uniqueWallet24hChangePercent?: number;
}

export async function fetchTokenOverview(
  address: string,
  chain: string = "solana"
): Promise<BirdeyeOverview | null> {
  if (!getBirdeyeKey()) return null;
  try {
    const res = await fetch(`${BASE}/defi/token_overview?address=${address}`, {
      headers: { accept: "application/json", "x-chain": chain, "X-API-KEY": getBirdeyeKey() },
    });
    if (!res.ok) return null;
    const d = (await res.json())?.data;
    if (!d) return null;
    return {
      holder: d.holder || 0,
      marketCap: d.marketCap || 0,
      liquidity: d.liquidity || 0,
      uniqueWallet24h: d.uniqueWallet24h,
      uniqueWallet24hChangePercent: d.uniqueWallet24hChangePercent,
    };
  } catch {
    return null;
  }
}

export async function fetchTopTraders(
  address: string,
  chain: string = "solana",
  timeFrame: string = "24h"
): Promise<BirdeyeTopTradersResult | null> {
  if (!getBirdeyeKey()) return null;

  try {
    const url = `${BASE}/defi/v2/tokens/top_traders?address=${address}&time_frame=${timeFrame}&sort_by=total_pnl&sort_type=desc&limit=10`;
    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        "x-chain": chain,
        "X-API-KEY": getBirdeyeKey(),
      },
    });

    if (!res.ok) return null;
    const json = await res.json();
    const items: BirdeyeTrader[] = json?.data?.items || [];

    if (items.length === 0) return null;

    const profitableCount = items.filter((t) => (t.totalPnl ?? 0) > 0).length;
    const sniperCount = items.filter((t) => t.tags?.includes("sniper")).length;
    const insiderCount = items.filter((t) => t.tags?.includes("insider")).length;
    const devCount = items.filter((t) => t.tags?.includes("dev")).length;

    const pnls = items.map((t) => t.totalPnl ?? 0);
    const topPnl = Math.max(...pnls);
    const avgPnl = pnls.reduce((a, b) => a + b, 0) / pnls.length;

    return {
      traders: items,
      totalTraders: items.length,
      profitableCount,
      sniperCount,
      insiderCount,
      devCount,
      topPnl,
      avgPnl,
    };
  } catch {
    return null;
  }
}
