/**
 * CEX Price Waterfall
 * For tokens that trade only on centralized exchanges (e.g. bStocks),
 * there is no DEX pair. This module resolves price by trying public
 * ticker APIs of major exchanges in order: Binance -> OKX -> Bybit -> Gate.
 * No API keys required.
 */

export interface CexPriceResult {
  price: number;
  exchange: string;
  pair: string;
  volume24hUsd: number | null;
  priceChangePct24h: number | null;
}

async function tryBinance(symbol: string): Promise<CexPriceResult | null> {
  try {
    const pair = `${symbol.toUpperCase()}USDT`;
    const res = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbol=${pair}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const d = await res.json();
    const price = parseFloat(d.lastPrice);
    if (!price || price <= 0) return null;
    return {
      price,
      exchange: "Binance",
      pair,
      volume24hUsd: parseFloat(d.quoteVolume) || null,
      priceChangePct24h: parseFloat(d.priceChangePercent) || null,
    };
  } catch {
    return null;
  }
}

async function tryOkx(symbol: string): Promise<CexPriceResult | null> {
  try {
    const pair = `${symbol.toUpperCase()}-USDT`;
    const res = await fetch(`https://www.okx.com/api/v5/market/ticker?instId=${pair}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const d = await res.json();
    const t = d?.data?.[0];
    if (!t) return null;
    const price = parseFloat(t.last);
    if (!price || price <= 0) return null;
    return {
      price,
      exchange: "OKX",
      pair,
      volume24hUsd: parseFloat(t.volCcy24h) || null,
      priceChangePct24h: null,
    };
  } catch {
    return null;
  }
}

async function tryBybit(symbol: string): Promise<CexPriceResult | null> {
  try {
    const pair = `${symbol.toUpperCase()}USDT`;
    const res = await fetch(`https://api.bybit.com/v5/market/tickers?category=spot&symbol=${pair}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const d = await res.json();
    const t = d?.result?.list?.[0];
    if (!t) return null;
    const price = parseFloat(t.lastPrice);
    if (!price || price <= 0) return null;
    return {
      price,
      exchange: "Bybit",
      pair,
      volume24hUsd: parseFloat(t.turnover24h) || null,
      priceChangePct24h: parseFloat(t.price24hPcnt) * 100 || null,
    };
  } catch {
    return null;
  }
}

async function tryGate(symbol: string): Promise<CexPriceResult | null> {
  try {
    const pair = `${symbol.toUpperCase()}_USDT`;
    const res = await fetch(`https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${pair}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const d = await res.json();
    const t = Array.isArray(d) ? d[0] : null;
    if (!t) return null;
    const price = parseFloat(t.last);
    if (!price || price <= 0) return null;
    return {
      price,
      exchange: "Gate",
      pair,
      volume24hUsd: parseFloat(t.quote_volume) || null,
      priceChangePct24h: parseFloat(t.change_percentage) || null,
    };
  } catch {
    return null;
  }
}

/**
 * Try to find the token's price on major CEXs by trading symbol.
 * Returns the first hit in priority order.
 */
export async function fetchCexPrice(symbol: string): Promise<CexPriceResult | null> {
  if (!symbol || symbol === "UNKNOWN") return null;

  // Try Binance first (most liquid), then others in parallel as fallback
  const binance = await tryBinance(symbol);
  if (binance) return binance;

  const [okx, bybit, gate] = await Promise.all([tryOkx(symbol), tryBybit(symbol), tryGate(symbol)]);
  return okx || bybit || gate;
}

// --- Binance product catalog (authoritative source for bStocks tags) ---

export interface BinanceProductInfo {
  symbol: string;
  fullName: string;
  tags: string[];
  circulatingSupply: number | null;
  price: number | null;
  isBStock: boolean;
}

let productCache: { data: Map<string, BinanceProductInfo>; expiry: number } | null = null;
const PRODUCT_CACHE_TTL = 3600_000; // 1 hour

async function loadBinanceProducts(): Promise<Map<string, BinanceProductInfo>> {
  if (productCache && productCache.expiry > Date.now()) return productCache.data;

  const map = new Map<string, BinanceProductInfo>();
  try {
    const res = await fetch(
      "https://www.binance.com/bapi/asset/v2/public/asset-service/product/get-products?includeEtf=true",
      { signal: AbortSignal.timeout(8000) }
    );
    if (res.ok) {
      const json = await res.json();
      const products = json?.data || [];
      for (const p of products) {
        if (!p.b || map.has(p.b)) continue;
        const tags: string[] = p.tags || [];
        map.set(p.b, {
          symbol: p.b,
          fullName: p.an || p.b,
          tags,
          circulatingSupply: p.cs || null,
          price: parseFloat(p.c) || null,
          isBStock: tags.includes("bStocks"),
        });
      }
    }
  } catch {
    // network failure: return empty map, don't cache
    return map;
  }
  productCache = { data: map, expiry: Date.now() + PRODUCT_CACHE_TTL };
  return map;
}

/**
 * Authoritative check: is this symbol listed on Binance, and is it tagged as a bStock?
 * This works even when the on-chain token name has no "bStocks" marker
 * (e.g. AXTIB's on-chain name is just "AXT").
 */
export async function fetchBinanceProductInfo(symbol: string): Promise<BinanceProductInfo | null> {
  if (!symbol || symbol === "UNKNOWN") return null;
  const products = await loadBinanceProducts();
  return products.get(symbol.toUpperCase()) || null;
}

// --- Listing time (first traded candle on Binance) ---

const listingTimeCache = new Map<string, number | null>();

/**
 * Resolve when a symbol first started trading on Binance by fetching its
 * earliest daily kline. Returns a unix ms timestamp, or null if unavailable.
 * Useful for flagging newly listed tokens that CMC hasn't indexed yet.
 */
export async function fetchBinanceListingTime(symbol: string): Promise<number | null> {
  if (!symbol || symbol === "UNKNOWN") return null;
  const key = symbol.toUpperCase();
  if (listingTimeCache.has(key)) return listingTimeCache.get(key) ?? null;

  try {
    const res = await fetch(
      `https://api.binance.com/api/v3/klines?symbol=${key}USDT&interval=1d&startTime=0&limit=1`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) {
      listingTimeCache.set(key, null);
      return null;
    }
    const klines = await res.json();
    const openTime = Array.isArray(klines) && klines[0]?.[0] ? Number(klines[0][0]) : null;
    listingTimeCache.set(key, openTime);
    return openTime;
  } catch {
    return null;
  }
}

/**
 * Fuzzy search Binance products by symbol or name.
 * Returns up to `limit` matches.
 */
export async function searchBinanceProducts(query: string, limit = 10): Promise<BinanceProductInfo[]> {
  if (!query || query.length < 2) return [];
  const products = await loadBinanceProducts();
  const q = query.toLowerCase();
  const results: BinanceProductInfo[] = [];

  for (const p of products.values()) {
    if (
      p.symbol.toLowerCase().includes(q) ||
      p.fullName.toLowerCase().includes(q)
    ) {
      results.push(p);
      if (results.length >= limit * 3) break;
    }
  }

  // Sort: bStocks first, then by whether symbol starts with query, then alphabetical
  results.sort((a, b) => {
    if (a.isBStock !== b.isBStock) return a.isBStock ? -1 : 1;
    const aStart = a.symbol.toLowerCase().startsWith(q) ? 0 : 1;
    const bStart = b.symbol.toLowerCase().startsWith(q) ? 0 : 1;
    if (aStart !== bStart) return aStart - bStart;
    return a.symbol.localeCompare(b.symbol);
  });

  return results.slice(0, limit);
}
