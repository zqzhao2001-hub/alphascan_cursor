function getCgKey(): string { return process.env.COINGECKO_API_KEY || ""; }
const BASE = "https://api.coingecko.com/api/v3";

function headers() {
  const h: Record<string, string> = { accept: "application/json" };
  const key = getCgKey();
  if (key) h["x-cg-demo-api-key"] = key;
  return h;
}

export interface CoinGeckoTokenData {
  priceUsd: number;
  marketCapUsd: number;
  fdvUsd: number;
  volumeH24Usd: number;
  totalReserveUsd: number;
}

export async function fetchCoinGeckoOnchain(
  address: string,
  network: string = "solana"
): Promise<CoinGeckoTokenData | null> {
  try {
    const url = `${BASE}/onchain/networks/${network}/tokens/${address}`;
    const res = await fetch(url, { headers: headers() });
    if (!res.ok) return null;
    const json = await res.json();
    const attr = json?.data?.attributes;
    if (!attr) return null;

    return {
      priceUsd: parseFloat(attr.price_change_percentage?.h24) || 0,
      marketCapUsd: parseFloat(attr.market_cap_usd) || 0,
      fdvUsd: parseFloat(attr.fdv_usd) || 0,
      volumeH24Usd: parseFloat(attr.volume_usd?.h24) || 0,
      totalReserveUsd: parseFloat(attr.total_reserve_in_usd) || 0,
    };
  } catch {
    return null;
  }
}

export async function fetchCoinGeckoPrice(
  address: string,
  network: string = "solana"
): Promise<number | null> {
  try {
    const url = `${BASE}/onchain/simple/networks/${network}/token_price/${address}`;
    const res = await fetch(url, { headers: headers() });
    if (!res.ok) return null;
    const json = await res.json();
    const prices = json?.data?.attributes?.token_prices;
    if (!prices) return null;
    const price = parseFloat(prices[address]);
    return isNaN(price) ? null : price;
  } catch {
    return null;
  }
}

export interface CrossValidation {
  dexScreenerPrice: number;
  coinGeckoPrice: number;
  priceDiffPct: number;
  consistent: boolean;
  volumeDiffPct: number | null;
}

export function crossValidatePrice(
  dexPrice: string | undefined,
  dexVolume24h: number | undefined,
  cgPrice: number | null,
  cgVolume: number | null
): CrossValidation | null {
  const dp = parseFloat(dexPrice || "0");
  if (!dp || !cgPrice) return null;

  const priceDiffPct = Math.abs((dp - cgPrice) / dp) * 100;
  const consistent = priceDiffPct <= 5;

  let volumeDiffPct: number | null = null;
  if (dexVolume24h && cgVolume && dexVolume24h > 0) {
    volumeDiffPct = Math.abs((dexVolume24h - cgVolume) / dexVolume24h) * 100;
  }

  return {
    dexScreenerPrice: dp,
    coinGeckoPrice: cgPrice,
    priceDiffPct,
    consistent,
    volumeDiffPct,
  };
}
