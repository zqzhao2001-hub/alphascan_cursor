const CMC_BASE = "https://pro-api.coinmarketcap.com/v1";

function getCmcKey(): string {
  return process.env.CMC_API_KEY || "";
}

// 1-hour cache for CMC data (supply/rank/tags rarely change)
const cmcCache = new Map<string, { data: CmcTokenData; expiry: number }>();
const CMC_CACHE_TTL = 3600_000; // 1 hour

export interface CmcTokenData {
  name: string;
  symbol: string;
  cmcRank: number | null;
  circulatingSupply: number;
  totalSupply: number;
  maxSupply: number | null;
  numMarketPairs: number;
  tags: string[];
  marketCap: number;
  fdv: number;
  volume24h: number;
  exchanges: string[];
}

export async function fetchCmcData(address: string, chain: string): Promise<CmcTokenData | null> {
  const key = getCmcKey();
  if (!key) return null;

  const cacheKey = `${chain}:${address.toLowerCase()}`;
  const cached = cmcCache.get(cacheKey);
  if (cached && cached.expiry > Date.now()) return cached.data;

  try {
    const infoRes = await fetch(`${CMC_BASE}/cryptocurrency/info?address=${address}`, {
      headers: { "X-CMC_PRO_API_KEY": key, accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!infoRes.ok) return null;
    const infoJson = await infoRes.json();
    const infoData = infoJson?.data;
    if (!infoData) return null;

    const id = Object.keys(infoData)[0];
    if (!id) return null;
    const info = infoData[id];

    // Get quotes for market data
    const quotesRes = await fetch(`${CMC_BASE}/cryptocurrency/quotes/latest?id=${id}`, {
      headers: { "X-CMC_PRO_API_KEY": key, accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });

    let marketCap = 0, fdv = 0, volume24h = 0, circulatingSupply = 0, totalSupply = 0;
    let maxSupply: number | null = null, cmcRank: number | null = null, numMarketPairs = 0;

    if (quotesRes.ok) {
      const quotesJson = await quotesRes.json();
      const qData = quotesJson?.data?.[id];
      if (qData) {
        circulatingSupply = qData.circulating_supply || 0;
        totalSupply = qData.total_supply || 0;
        maxSupply = qData.max_supply || null;
        cmcRank = qData.cmc_rank || null;
        numMarketPairs = qData.num_market_pairs || 0;
        const quote = qData.quote?.USD;
        if (quote) {
          marketCap = quote.market_cap || 0;
          fdv = quote.fully_diluted_market_cap || 0;
          volume24h = quote.volume_24h || 0;
        }
      }
    }

    const tags: string[] = info.tags || [];
    const exchanges = extractExchangesFromTags(tags);

    const result: CmcTokenData = {
      name: info.name || "",
      symbol: info.symbol || "",
      cmcRank,
      circulatingSupply,
      totalSupply,
      maxSupply,
      numMarketPairs,
      tags,
      marketCap,
      fdv,
      volume24h,
      exchanges,
    };
    cmcCache.set(cacheKey, { data: result, expiry: Date.now() + CMC_CACHE_TTL });
    return result;
  } catch {
    return null;
  }
}

function extractExchangesFromTags(tags: string[]): string[] {
  const exchangeMap: Record<string, string> = {
    "binance-listing": "Binance",
    "binance-ecosystem": "Binance",
    "coinbase-ventures-portfolio": "Coinbase",
    "okx-listing": "OKX",
    "kraken-listing": "Kraken",
    "bybit-listing": "Bybit",
    "bitfinex-listing": "Bitfinex",
    "huobi-listing": "HTX",
    "kucoin-listing": "KuCoin",
    "gate-listing": "Gate.io",
    "upbit-listing": "Upbit",
  };

  const found = new Set<string>();
  for (const tag of tags) {
    const mapped = exchangeMap[tag];
    if (mapped) found.add(mapped);
  }
  return Array.from(found);
}

/**
 * When CMC returns multiple tokens for the same symbol, pick the best match:
 * 1. Prefer items tagged as tokenized stocks (bStocks/xStocks are all tagged so on CMC)
 * 2. Prefer items whose name overlaps the exchange's full name (e.g. Binance "AXT (bStocks)")
 * 3. Otherwise fall back to the highest CMC rank (lowest number)
 */
function pickBestCmcMatch(items: Record<string, unknown>[], nameHint?: string): Record<string, unknown> {
  if (items.length === 1) return items[0];

  const getTags = (it: Record<string, unknown>): string[] =>
    ((it.tags as (string | { slug: string })[]) || []).map((t) => (typeof t === "string" ? t : t.slug));

  const tokenized = items.filter((it) =>
    getTags(it).some((t) => t.includes("tokenized") || t === "bstocks" || t === "xstocks")
  );
  if (tokenized.length === 1) return tokenized[0];

  const pool = tokenized.length > 0 ? tokenized : items;

  if (nameHint) {
    // Compare word overlap between CMC name and the hint (e.g. "AXT (bStocks)" vs "AXT Tokenized Stock")
    const hintWords = nameHint.toLowerCase().replace(/[()]/g, " ").split(/\s+/).filter((w) => w.length >= 2);
    let best: Record<string, unknown> | null = null;
    let bestScore = 0;
    for (const it of pool) {
      const name = String(it.name || "").toLowerCase();
      const score = hintWords.filter((w) => name.includes(w)).length;
      if (score > bestScore) {
        bestScore = score;
        best = it;
      }
    }
    if (best && bestScore > 0) return best;
  }

  // Highest rank wins (rank 1 is best; unranked goes last)
  return [...pool].sort((a, b) => ((a.cmc_rank as number) || 1e9) - ((b.cmc_rank as number) || 1e9))[0];
}

/**
 * Fetch CMC data by trading symbol (for CEX-only tokens like bStocks).
 * Uses v2 quotes endpoint which supports symbol lookup directly.
 * `nameHint` (e.g. Binance's fullName) disambiguates symbol collisions.
 */
export async function fetchCmcDataBySymbol(symbol: string, nameHint?: string): Promise<CmcTokenData | null> {
  const key = getCmcKey();
  if (!key || !symbol) return null;

  const cacheKey = `sym:${symbol.toUpperCase()}`;
  const cached = cmcCache.get(cacheKey);
  if (cached && cached.expiry > Date.now()) return cached.data;

  try {
    const res = await fetch(
      `${CMC_BASE.replace("/v1", "/v2")}/cryptocurrency/quotes/latest?symbol=${encodeURIComponent(symbol.toUpperCase())}`,
      {
        headers: { "X-CMC_PRO_API_KEY": key, accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const items = json?.data?.[symbol.toUpperCase()];
    if (!items || (Array.isArray(items) && items.length === 0)) return null;

    const qData = Array.isArray(items) ? pickBestCmcMatch(items, nameHint) : items;
    const quote = qData.quote?.USD || {};

    const result: CmcTokenData = {
      name: qData.name || "",
      symbol: qData.symbol || symbol,
      cmcRank: qData.cmc_rank || null,
      circulatingSupply: qData.circulating_supply || 0,
      totalSupply: qData.total_supply || 0,
      maxSupply: qData.max_supply || null,
      numMarketPairs: qData.num_market_pairs || 0,
      tags: (qData.tags || []).map((t: string | { slug: string }) => typeof t === "string" ? t : t.slug),
      marketCap: quote.market_cap || 0,
      fdv: quote.fully_diluted_market_cap || 0,
      volume24h: quote.volume_24h || 0,
      exchanges: [],
    };

    cmcCache.set(cacheKey, { data: result, expiry: Date.now() + CMC_CACHE_TTL });
    return result;
  } catch {
    return null;
  }
}
