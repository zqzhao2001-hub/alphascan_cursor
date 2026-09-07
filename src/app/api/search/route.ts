import { NextRequest, NextResponse } from "next/server";
import { searchBinanceProducts } from "@/lib/cex-price";

export interface SearchResult {
  symbol: string;
  name: string;
  chain: string;
  address: string | null;
  price: number | null;
  liquidity: number | null;
  venue: "cex" | "dex";
  isBStock: boolean;
  tags?: string[];
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim();
  if (!q || q.length < 2) {
    return NextResponse.json({ results: [] });
  }

  const results: SearchResult[] = [];

  // Parallel: Binance catalog + DexScreener search
  const [binanceResults, dexResults] = await Promise.all([
    searchBinanceProducts(q, 8),
    searchDexScreener(q),
  ]);

  // Binance CEX results
  for (const p of binanceResults) {
    results.push({
      symbol: p.symbol,
      name: p.fullName,
      chain: "binance",
      address: null,
      price: p.price,
      liquidity: null,
      venue: "cex",
      isBStock: p.isBStock,
      tags: p.tags,
    });
  }

  // DexScreener DEX results (dedupe against Binance by symbol)
  const cexSymbols = new Set(results.map((r) => r.symbol.toLowerCase()));
  for (const d of dexResults) {
    if (cexSymbols.has(d.symbol.toLowerCase()) && d.liquidity && d.liquidity < 50000) {
      continue; // Skip low-liq DEX dupes of CEX tokens
    }
    results.push(d);
  }

  // Sort: CEX bStocks first, then CEX, then DEX by liquidity desc
  results.sort((a, b) => {
    if (a.isBStock !== b.isBStock) return a.isBStock ? -1 : 1;
    if (a.venue !== b.venue) return a.venue === "cex" ? -1 : 1;
    return (b.liquidity || 0) - (a.liquidity || 0);
  });

  return NextResponse.json({ results: results.slice(0, 15) });
}

async function searchDexScreener(query: string): Promise<SearchResult[]> {
  try {
    const res = await fetch(
      `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(query)}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const pairs = data?.pairs || [];

    // Dedupe by baseToken address+chain, keep highest liquidity
    const seen = new Map<string, SearchResult>();
    for (const p of pairs.slice(0, 30)) {
      const key = `${p.chainId}:${p.baseToken?.address}`;
      const existing = seen.get(key);
      const liq = p.liquidity?.usd || 0;
      if (existing && (existing.liquidity || 0) >= liq) continue;

      const chainMap: Record<string, string> = { ethereum: "ethereum", bsc: "bsc", base: "base", solana: "solana" };
      const chain = chainMap[p.chainId] || p.chainId;

      seen.set(key, {
        symbol: p.baseToken?.symbol || "?",
        name: p.baseToken?.name || "?",
        chain,
        address: p.baseToken?.address || null,
        price: parseFloat(p.priceUsd) || null,
        liquidity: liq,
        venue: "dex",
        isBStock: false,
      });
    }

    return Array.from(seen.values());
  } catch {
    return [];
  }
}
