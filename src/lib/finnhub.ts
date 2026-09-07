/**
 * Finnhub data source for stock tokens.
 * Provides earnings dates, company profile (industry/market cap), and beta.
 * Free tier: 60 req/min. No auth beyond token query param.
 */

function getKey(): string {
  return process.env.FINNHUB_API_KEY || "";
}

const BASE = "https://finnhub.io/api/v1";

// Company fundamentals rarely change; cache 6h. Earnings dates cache 6h too.
const cache = new Map<string, { data: unknown; expiry: number }>();
const CACHE_TTL = 6 * 3600_000;

async function cachedFetch<T>(url: string, cacheKey: string): Promise<T | null> {
  const key = getKey();
  if (!key) return null;

  const hit = cache.get(cacheKey);
  if (hit && hit.expiry > Date.now()) return hit.data as T;

  try {
    const res = await fetch(`${url}&token=${key}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const json = (await res.json()) as T;
    cache.set(cacheKey, { data: json, expiry: Date.now() + CACHE_TTL });
    return json;
  } catch {
    return null;
  }
}

export interface StockProfile {
  industry: string | null;
  marketCapMillion: number | null;
  shareOutstanding: number | null;
  beta: number | null;
  exchange: string | null;
  country: string | null;
  logo: string | null;
}

export async function fetchStockProfile(ticker: string): Promise<StockProfile | null> {
  const profile = await cachedFetch<Record<string, unknown>>(
    `${BASE}/stock/profile2?symbol=${encodeURIComponent(ticker)}`,
    `profile:${ticker}`
  );
  if (!profile || !profile.ticker) return null;

  // Beta lives in the metric endpoint
  const metrics = await cachedFetch<{ metric?: Record<string, number> }>(
    `${BASE}/stock/metric?symbol=${encodeURIComponent(ticker)}&metric=all`,
    `metric:${ticker}`
  );

  return {
    industry: (profile.finnhubIndustry as string) || null,
    marketCapMillion: typeof profile.marketCapitalization === "number" ? profile.marketCapitalization : null,
    shareOutstanding: typeof profile.shareOutstanding === "number" ? profile.shareOutstanding : null,
    beta: metrics?.metric?.beta ?? null,
    exchange: (profile.exchange as string) || null,
    country: (profile.country as string) || null,
    logo: (profile.logo as string) || null,
  };
}

export interface EarningsInfo {
  /** Next earnings date (YYYY-MM-DD), future-most-recent */
  nextDate: string | null;
  /** Days until next earnings (negative if only past dates known) */
  daysUntil: number | null;
  /** amc = after market close, bmo = before market open */
  hour: string | null;
  epsEstimate: number | null;
  /** Within the volatility-risk window (<= 7 days) */
  isNear: boolean;
}

function fmtDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function fetchEarningsInfo(ticker: string): Promise<EarningsInfo | null> {
  const today = new Date();
  const to = new Date(today.getTime() + 120 * 24 * 3600_000); // look 120 days ahead
  const from = new Date(today.getTime() - 7 * 24 * 3600_000); // small backward window

  const data = await cachedFetch<{ earningsCalendar?: Array<Record<string, unknown>> }>(
    `${BASE}/calendar/earnings?from=${fmtDate(from)}&to=${fmtDate(to)}&symbol=${encodeURIComponent(ticker)}`,
    `earnings:${ticker}`
  );
  if (!data?.earningsCalendar || data.earningsCalendar.length === 0) return null;

  // Pick the soonest date that is today or later
  const todayStr = fmtDate(today);
  const upcoming = data.earningsCalendar
    .filter((e) => typeof e.date === "string" && (e.date as string) >= todayStr)
    .sort((a, b) => (a.date as string).localeCompare(b.date as string));

  const target = upcoming[0] || data.earningsCalendar.sort((a, b) => (b.date as string).localeCompare(a.date as string))[0];
  if (!target?.date) return null;

  const nextDate = target.date as string;
  const diffMs = new Date(nextDate + "T00:00:00Z").getTime() - new Date(todayStr + "T00:00:00Z").getTime();
  const daysUntil = Math.round(diffMs / (24 * 3600_000));

  return {
    nextDate,
    daysUntil,
    hour: (target.hour as string) || null,
    epsEstimate: typeof target.epsEstimate === "number" ? target.epsEstimate : null,
    isNear: daysUntil >= 0 && daysUntil <= 7,
  };
}
