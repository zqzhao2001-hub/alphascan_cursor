import { getCatalogHot } from "./token-catalog";

export interface HotToken {
  key: string;
  address: string | null;
  chain: string;
  symbol: string;
  name: string | null;
  venue: "dex" | "cex";
  count: number;
  lastPrice: number | null;
  lastAt: number;
}

/** Hot ranking now reads from global token_catalog. */
export async function getHotTokens(limit = 10): Promise<HotToken[]> {
  const rows = await getCatalogHot(limit);
  return rows.map((r) => ({
    key: r.key,
    address: r.address,
    chain: r.chain,
    symbol: r.symbol,
    name: r.name,
    venue: (r.venue as "dex" | "cex") || "dex",
    count: r.queryCount,
    lastPrice: r.lastPrice,
    lastAt: r.lastQueriedAt,
  }));
}
