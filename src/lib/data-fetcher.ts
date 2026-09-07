import type { GoPlusTokenSecurity, DexScreenerPair, CacheEntry, TokenReport } from "./types";
import { buildReport } from "./rule-engine";
import { saveSnapshot } from "./snapshot-store";
import { fetchRugCheck, type RugCheckSummary } from "./rugcheck";
import { fetchSolscanData, type SolscanEnrichedData } from "./solscan";
import { detectStockToken, checkFakeToken, checkPriceAnchor } from "./stock-token";
import { fetchTopTraders, fetchTokenOverview } from "./birdeye";
import { fetchHeliusData } from "./helius";
import { fetchCoinGeckoPrice, fetchCoinGeckoOnchain, crossValidatePrice } from "./coingecko";
import { fetchEtherscanData } from "./etherscan";
import { fetchCmcData } from "./cmc";
import { storage } from "./storage";

// L1: in-memory cache (fast, volatile)
const memCache = new Map<string, CacheEntry>();
// L2: persistent storage (survives restarts)
const CACHE_TTL = 300_000; // 5 minutes

function getCacheKey(address: string, chain: string) {
  return `${chain}:${address.toLowerCase()}`;
}

function storageKey(address: string, chain: string) {
  return `report-${getCacheKey(address, chain)}`;
}

export async function getCached(address: string, chain: string): Promise<TokenReport | null> {
  const key = getCacheKey(address, chain);
  // L1 check
  const mem = memCache.get(key);
  if (mem && mem.expiry > Date.now()) return mem.report;
  // L2 check
  const persisted = await storage.get<CacheEntry>(storageKey(address, chain));
  if (persisted && persisted.expiry > Date.now()) {
    memCache.set(key, persisted);
    return persisted.report;
  }
  return null;
}

function setCache(address: string, chain: string, report: TokenReport) {
  const entry: CacheEntry = { report, expiry: Date.now() + CACHE_TTL };
  const key = getCacheKey(address, chain);
  memCache.set(key, entry);
  storage.set(storageKey(address, chain), entry).catch(() => {});
}

const CHAIN_MAP: Record<string, string> = {
  solana: "solana",
  ethereum: "1",
  bsc: "56",
  base: "8453",
};

export async function fetchGoPlus(address: string, chain: string): Promise<GoPlusTokenSecurity> {
  const chainId = CHAIN_MAP[chain] || "solana";
  const url = `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${address}`;

  try {
    const res = await fetch(url, { next: { revalidate: 60 } });
    const data = await res.json();
    const result = data?.result?.[address.toLowerCase()] || data?.result?.[address] || {};
    return result as GoPlusTokenSecurity;
  } catch {
    return {};
  }
}

export async function fetchDexScreener(address: string): Promise<DexScreenerPair | null> {
  const url = `https://api.dexscreener.com/latest/dex/tokens/${address}`;

  try {
    const res = await fetch(url, { next: { revalidate: 30 } });
    const data = await res.json();
    const pairs = data?.pairs;
    if (!pairs || pairs.length === 0) return null;
    // Return the highest liquidity pair
    return pairs.sort((a: DexScreenerPair, b: DexScreenerPair) =>
      (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0)
    )[0];
  } catch {
    return null;
  }
}

export async function fetchDexScreenerPrice(address: string): Promise<number | null> {
  const pair = await fetchDexScreener(address);
  if (!pair?.priceUsd) return null;
  const price = parseFloat(pair.priceUsd);
  return price > 0 ? price : null;
}

export async function analyzeToken(address: string, chain: string): Promise<TokenReport> {
  const cached = await getCached(address, chain);
  if (cached) return cached;

  let rugcheck: RugCheckSummary | null = null;

  if (chain === "solana") {
    // Solana: RugCheck + DEXScreener + Solscan + Birdeye + Helius + CMC + CoinGecko (all parallel)
    const [rc, pair, solscan, birdeye, overview, helius, cmcSol, cgPrice, cgData] = await Promise.all([
      fetchRugCheck(address),
      fetchDexScreener(address),
      fetchSolscanData(address),
      fetchTopTraders(address, "solana"),
      fetchTokenOverview(address, "solana"),
      fetchHeliusData(address),
      fetchCmcData(address, "solana"),
      fetchCoinGeckoPrice(address, "solana"),
      fetchCoinGeckoOnchain(address, "solana"),
    ]);
    rugcheck = rc;
    const goplus = rugcheckToGoPlus(rugcheck);
    const holderCount = solscan?.holderCount || overview?.holder || 0;
    const enrichedSolscan: SolscanEnrichedData | null =
      solscan ?? (overview ? { holderCount: overview.holder, topHolders: [], top10Pct: 0 } : null);
    if (holderCount > 0) {
      goplus.holder_count = holderCount.toString();
    }
    if (solscan && solscan.top10Pct > 0) {
      goplus.top_10_holder_rate = (solscan.top10Pct / 100).toString();
    }
    const report = await buildReport(address, chain, goplus, pair, rugcheck, enrichedSolscan, birdeye, helius, cmcSol);

    // Cross-validate price with CoinGecko (already fetched in parallel)
    const cv = crossValidatePrice(pair?.priceUsd, pair?.volume?.h24, cgPrice, cgData?.volumeH24Usd ?? null);
    if (cv) report.crossValidation = cv;
    if (cgData) report.rawData.coingecko = { marketCapUsd: cgData.marketCapUsd, fdvUsd: cgData.fdvUsd, volumeH24Usd: cgData.volumeH24Usd };

    // CMC enrichment
    if (cmcSol) report.rawData.cmc = { exchanges: cmcSol.exchanges, cmcRank: cmcSol.cmcRank, numMarketPairs: cmcSol.numMarketPairs, tags: cmcSol.tags, circulatingSupply: cmcSol.circulatingSupply, totalSupply: cmcSol.totalSupply, maxSupply: cmcSol.maxSupply };

    // Stock token detection (addon, does not alter scoring)
    await enrichStockTokenInfo(report, address, pair);

    setCache(address, chain, report);
    saveSnapshot({
      address, chain, timestamp: Date.now(),
      holderCount,
      volume24h: pair?.volume?.h24 || 0,
      liquidityUsd: pair?.liquidity?.usd || 0,
      priceUsd: pair?.priceUsd || "0",
      buys24h: pair?.txns?.h24?.buys || 0,
      sells24h: pair?.txns?.h24?.sells || 0,
    }).catch(() => {});
    return report;
  }

  // Non-Solana: Etherscan (primary) + GoPlus (enhancement) + DEXScreener + Birdeye + CMC
  const cgNetwork = chain === "ethereum" ? "eth" : chain === "bsc" ? "bsc" : chain;
  const [goplus, pair, birdeye, etherscan, cmcData, cgPrice, cgData] = await Promise.all([
    fetchGoPlus(address, chain),
    fetchDexScreener(address),
    fetchTopTraders(address, chain),
    fetchEtherscanData(address, chain),
    fetchCmcData(address, chain),
    fetchCoinGeckoPrice(address, cgNetwork),
    fetchCoinGeckoOnchain(address, cgNetwork),
  ]);

  // Build a merged security profile: Etherscan as backbone, GoPlus as enhancement
  const merged: GoPlusTokenSecurity = { ...goplus };
  if (etherscan) {
    if (etherscan.contract) {
      if (etherscan.contract.isVerified) merged.is_open_source = "1";
      else if (!merged.is_open_source) merged.is_open_source = "0";
      if (etherscan.contract.isProxy) merged.is_proxy = "1";
    }
    // Name/symbol fallback for CEX-only tokens without DEX pairs
    const m = merged as { token_name?: string; token_symbol?: string };
    if (etherscan.token?.tokenName && !m.token_name) m.token_name = etherscan.token.tokenName;
    if (etherscan.token?.symbol && !m.token_symbol) m.token_symbol = etherscan.token.symbol;
    if (etherscan.topHolders.length > 0) {
      const top10Pct = etherscan.topHolders.reduce((s, h) => s + h.percent, 0);
      merged.top_10_holder_rate = (top10Pct / 100).toString();
    }
    if (!merged.is_open_source) merged.is_open_source = "0";
  }

  const report = await buildReport(address, chain, merged, pair, null, null, birdeye, null, cmcData);

  // Cross-validate with CoinGecko (already fetched in parallel)
  const cv = crossValidatePrice(pair?.priceUsd, pair?.volume?.h24, cgPrice, cgData?.volumeH24Usd ?? null);
  if (cv) report.crossValidation = cv;
  if (cgData) report.rawData.coingecko = { marketCapUsd: cgData.marketCapUsd, fdvUsd: cgData.fdvUsd, volumeH24Usd: cgData.volumeH24Usd };
  if (cmcData) report.rawData.cmc = { exchanges: cmcData.exchanges, cmcRank: cmcData.cmcRank, numMarketPairs: cmcData.numMarketPairs, tags: cmcData.tags, circulatingSupply: cmcData.circulatingSupply, totalSupply: cmcData.totalSupply, maxSupply: cmcData.maxSupply };

  // Stock token detection (addon, does not alter scoring)
  await enrichStockTokenInfo(report, address, pair);

  setCache(address, chain, report);
  saveSnapshot({
    address, chain, timestamp: Date.now(),
    holderCount: parseInt(goplus.holder_count || "0"),
    volume24h: pair?.volume?.h24 || 0,
    liquidityUsd: pair?.liquidity?.usd || 0,
    priceUsd: pair?.priceUsd || "0",
    buys24h: pair?.txns?.h24?.buys || 0,
    sells24h: pair?.txns?.h24?.sells || 0,
  }).catch(() => {});
  return report;
}

function rugcheckToGoPlus(rc: RugCheckSummary | null): GoPlusTokenSecurity {
  if (!rc) return {};

  const hasDanger = rc.risks.some((r) => r.level === "danger");
  const singleHolder = rc.risks.find((r) => r.name.includes("Single holder"));
  const highConcentration = rc.risks.find((r) => r.name.includes("holder concentration"));

  return {
    is_honeypot: "0",
    is_open_source: "1",
    is_mintable: rc.risks.some((r) => r.name.toLowerCase().includes("mint")) ? "1" : "0",
    sell_tax: "0",
    buy_tax: "0",
    top_10_holder_rate: highConcentration ? "0.5" : singleHolder ? (parseFloat(singleHolder.value) / 100).toString() : "0",
    holder_count: "0", // RugCheck doesn't provide exact holder count
    lp_holders: rc.lpLockedPct > 0 ? [{ address: "locked", percent: (rc.lpLockedPct / 100).toString(), is_locked: 1 }] : [],
    lp_holder_count: "1",
    owner_change_balance: hasDanger ? "1" : "0",
  };
}

// In-memory archive for track record
const archive: TokenReport[] = [];

export function archiveReport(report: TokenReport) {
  archive.push(report);
  if (archive.length > 10000) archive.shift();
}

async function enrichStockTokenInfo(report: TokenReport, address: string, pair: DexScreenerPair | null) {
  const symbol = report.symbol;
  const name = report.name;
  const labels = (pair as unknown as { labels?: string[] })?.labels;
  const website = (pair as unknown as { info?: { websites?: Array<{ url: string }> } })?.info?.websites?.[0]?.url;

  let stockInfo = detectStockToken(symbol, name, labels, website);

  // Pattern match failed: consult Binance product catalog (authoritative).
  // On-chain names of official bStocks often lack the "bStocks" marker
  // (e.g. AXTIB's on-chain name is just "AXT"), but Binance tags them.
  let binanceProduct: Awaited<ReturnType<typeof import("./cex-price").fetchBinanceProductInfo>> = null;
  if (!stockInfo.isStockToken && symbol !== "UNKNOWN") {
    const { fetchBinanceProductInfo } = await import("./cex-price");
    binanceProduct = await fetchBinanceProductInfo(symbol);
    if (binanceProduct?.isBStock) {
      stockInfo = detectStockToken(symbol, binanceProduct.fullName, ["bStocks"]);
    }
  }
  if (!stockInfo.isStockToken) return;

  // Check if fake
  const fakeCheck = checkFakeToken(symbol, address);

  // Resolve price: DEX pair first; for CEX-only tokens (e.g. bStocks) fall back to exchange tickers
  let tokenPrice = 0;
  let tradingVenue: "dex" | "cex" | "unknown" = "unknown";
  let cexInfo: { exchange: string; pair: string; price: number; volume24hUsd: number | null } | undefined;

  if (pair?.priceUsd && parseFloat(pair.priceUsd) > 0) {
    tokenPrice = parseFloat(pair.priceUsd);
    tradingVenue = "dex";
  } else {
    const { fetchCexPrice } = await import("./cex-price");
    const cex = await fetchCexPrice(symbol);
    if (cex) {
      tokenPrice = cex.price;
      tradingVenue = "cex";
      cexInfo = { exchange: cex.exchange, pair: cex.pair, price: cex.price, volume24hUsd: cex.volume24hUsd };
    }
  }

  // Check price anchor if we have a ticker and a price
  let anchor: { onChainPrice: number; realStockPrice: number | null; deviationPct: number | null; status: string } | undefined;
  if (stockInfo.underlyingTicker && tokenPrice > 0) {
    anchor = await checkPriceAnchor(tokenPrice, stockInfo.underlyingTicker, stockInfo.tokenType);
  }

  // A "stock token" on DEX with tiny liquidity while the same symbol trades on a CEX
  // is a strong copycat signal
  let isSuspectedFake = fakeCheck.isSuspectedFake;
  let fakeReason = fakeCheck.reason;
  if (!isSuspectedFake && tradingVenue === "dex" && (pair?.liquidity?.usd || 0) < 10000) {
    const { fetchCexPrice } = await import("./cex-price");
    const cex = await fetchCexPrice(symbol);
    if (cex && tokenPrice > 0) {
      const dev = Math.abs((tokenPrice - cex.price) / cex.price) * 100;
      if (dev > 10) {
        isSuspectedFake = true;
        fakeReason = `同名代币在 ${cex.exchange} 交易价 $${cex.price}，DEX 价 $${tokenPrice.toPrecision(4)} 偏差 ${dev.toFixed(0)}%，且 DEX 流动性极低，疑似仿盘`;
      }
    }
  }

  report.stockToken = {
    ...stockInfo,
    anchor,
    isSuspectedFake,
    fakeReason,
    tradingVenue,
    cexInfo,
  };
}

export function getArchive(): TokenReport[] {
  return archive.slice(-100);
}

// Fire-and-forget: check pending 7-day records
export async function runPendingChecks(): Promise<void> {
  const { getPendingChecks, updateRecord, evaluatePrediction } = await import("./track-record");
  const { fetchCoinGeckoPrice } = await import("./coingecko");

  const pending = await getPendingChecks();
  if (pending.length === 0) return;

  for (const record of pending.slice(0, 5)) {
    const networkMap: Record<string, string> = { solana: "solana", bsc: "bsc", base: "base", arbitrum: "arbitrum-one", polygon: "polygon-pos" };
    const network = networkMap[record.chain] || "eth";
    let price = await fetchCoinGeckoPrice(record.address, network);

    if (!price || price <= 0) {
      price = await fetchDexScreenerPrice(record.address);
    }

    if (!price || price <= 0) {
      const days = (Date.now() - record.analyzedAt) / (1000 * 60 * 60 * 24);
      if (days >= 7) {
        await updateRecord(record.id, {
          checkedAt: Date.now(), priceAtCheck: 0, priceChangePct: -100,
          outcome: "rugged", prediction_correct: record.overallVerdict === "red" || record.vetoed,
        });
      }
      continue;
    }

    const evaluation = evaluatePrediction(record, price);
    await updateRecord(record.id, evaluation);
  }
}
