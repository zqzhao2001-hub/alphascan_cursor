import { NextRequest, NextResponse } from "next/server";
import { fetchBinanceProductInfo, fetchCexPrice, fetchBinanceListingTime } from "@/lib/cex-price";
import { fetchCmcDataBySymbol } from "@/lib/cmc";
import {
  detectStockToken,
  checkPriceAnchor,
  fetchStockQuote,
  computeStockSignals,
  penetrationToLiquidityTier,
  fetchCorporateActions,
  type AnchorCheck,
  type StockSignals,
  type StockFundamentals,
} from "@/lib/stock-token";
import { fetchStockProfile, fetchEarningsInfo, type EarningsInfo } from "@/lib/finnhub";
import { getCurrentUser } from "@/lib/auth";
import { recordUserTokenQuery } from "@/lib/token-catalog";

const NEW_LISTING_WINDOW_MS = 30 * 24 * 3600_000; // 30 days

export interface CexReport {
  symbol: string;
  name: string;
  isBStock: boolean;
  tags: string[];
  price: number | null;
  volume24hUsd: number | null;
  priceChangePct24h: number | null;
  circulatingSupply: number | null;
  totalSupply: number | null;
  marketCap: number | null;
  fdv: number | null;
  cmcRank: number | null;
  exchange: string | null;
  /** Circulating shares of the UNDERLYING stock (Binance `cs` field) — NOT the token supply */
  underlyingSharesOutstanding: number | null;
  /** First trade timestamp on Binance (unix ms) */
  listedAt: number | null;
  /** Listed within the last 30 days */
  isNewListing: boolean;
  /** True when CMC has not indexed this token yet (supply/mcap unavailable) */
  cmcMissing: boolean;
  stockToken: {
    isStockToken: boolean;
    issuer: string | null;
    isVerifiedIssuer: boolean;
    underlyingTicker: string | null;
    underlyingName: string | null;
    tokenType: "single" | "etf" | "leveraged" | null;
    warnings: string[];
    anchor: AnchorCheck | null;
    signals: StockSignals | null;
    underlyingLongName: string | null;
    underlyingExchange: string | null;
    fundamentals: StockFundamentals | null;
    earnings: EarningsInfo | null;
  } | null;
}

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol")?.trim().toUpperCase();
  if (!symbol) {
    return NextResponse.json({ error: "symbol required" }, { status: 400 });
  }

  // Product catalog first (usually cached) so its fullName can disambiguate the CMC lookup
  const product = await fetchBinanceProductInfo(symbol);

  const [cmcData, cex, listedAt] = await Promise.all([
    fetchCmcDataBySymbol(symbol, product?.fullName),
    fetchCexPrice(symbol),
    fetchBinanceListingTime(symbol),
  ]);

  if (!product && !cmcData) {
    return NextResponse.json({ error: "Symbol not found" }, { status: 404 });
  }

  // Price: live CEX ticker > CMC derived > Binance catalog snapshot
  const cmcDerivedPrice =
    cmcData && cmcData.circulatingSupply > 0 ? cmcData.marketCap / cmcData.circulatingSupply : null;
  const price = cex?.price ?? cmcDerivedPrice ?? product?.price ?? null;
  const volume24hUsd = cex?.volume24hUsd ?? cmcData?.volume24h ?? null;
  const priceChangePct24h = cex?.priceChangePct24h ?? null;

  // Supply/Market data: CMC is authoritative for token supply.
  // Binance's `cs` field is the underlying stock's share count — kept separate below.
  const circulatingSupply = cmcData?.circulatingSupply || null;
  const totalSupply = cmcData?.totalSupply || null;
  const marketCap = cmcData?.marketCap || (price && circulatingSupply ? price * circulatingSupply : null);
  const fdv = cmcData?.fdv || null;
  const cmcRank = cmcData?.cmcRank || null;

  const name = product?.fullName || cmcData?.name || symbol;
  const isBStock = product?.isBStock || false;
  const tags = product?.tags || [];

  const isNewListing = listedAt !== null && Date.now() - listedAt < NEW_LISTING_WINDOW_MS;
  const cmcMissing = !cmcData;

  // Stock token detection
  const stockInfo = detectStockToken(symbol, name, tags);
  const underlyingShares = stockInfo.isStockToken ? product?.circulatingSupply ?? null : null;

  let anchor: AnchorCheck | null = null;
  let signals: StockSignals | null = null;
  let underlyingLongName: string | null = null;
  let underlyingExchange: string | null = null;
  let fundamentals: StockFundamentals | null = null;
  let earnings: EarningsInfo | null = null;

  if (stockInfo.isStockToken && stockInfo.underlyingTicker && price && price > 0) {
    const ticker = stockInfo.underlyingTicker;
    // Tokenization penetration: token supply / underlying shares outstanding
    const penetrationPct =
      circulatingSupply && underlyingShares && underlyingShares > 0
        ? (circulatingSupply / underlyingShares) * 100
        : null;

    // Fetch all underlying-stock data sources in parallel
    const [quote, profile, earningsInfo, corpActions] = await Promise.all([
      fetchStockQuote(ticker),
      fetchStockProfile(ticker),
      fetchEarningsInfo(ticker),
      fetchCorporateActions(ticker),
    ]);

    const liquidityTier = penetrationToLiquidityTier(
      penetrationPct != null ? (penetrationPct >= 1 ? "deep" : penetrationPct >= 0.1 ? "normal" : "niche") : null
    );

    anchor = await checkPriceAnchor(price, ticker, stockInfo.tokenType, liquidityTier, quote);

    if (quote) {
      signals = computeStockSignals(quote, price, penetrationPct);
      underlyingLongName = quote.longName;
      underlyingExchange = quote.exchangeName;
    }

    earnings = earningsInfo;

    if (profile || corpActions.length > 0) {
      fundamentals = {
        industry: profile?.industry ?? null,
        beta: profile?.beta ?? null,
        marketCapMillion: profile?.marketCapMillion ?? null,
        recentActions: corpActions,
      };
    }
  }

  const report: CexReport = {
    symbol,
    name,
    isBStock,
    tags,
    price,
    volume24hUsd,
    priceChangePct24h,
    circulatingSupply,
    totalSupply,
    marketCap,
    fdv,
    cmcRank,
    exchange: cex?.exchange ?? "Binance",
    underlyingSharesOutstanding: underlyingShares,
    listedAt,
    isNewListing,
    cmcMissing,
    stockToken: stockInfo.isStockToken
      ? { ...stockInfo, anchor, signals, underlyingLongName, underlyingExchange, fundamentals, earnings }
      : null,
  };

  // Global catalog (+ personal history if logged in). Never touches daily pool.
  const user = await getCurrentUser();
  recordUserTokenQuery({
    userId: user?.id ?? null,
    venue: "cex",
    chain: "cex",
    address: null,
    symbol,
    name,
    price,
    score: null,
    verdict: null,
    analyzedAt: Date.now(),
  }).catch(() => {});

  return NextResponse.json(report);
}
