import { and, desc, eq } from "drizzle-orm";
import { db } from "./db";
import { watchlist, type WatchlistRow } from "./db/schema";

export type WatchItem = {
  id: number;
  venue: "dex" | "cex";
  chain: string | null;
  address: string | null;
  symbol: string;
  name: string | null;
  createdAt: number;
};

function rowToItem(r: WatchlistRow): WatchItem {
  return {
    id: r.id,
    venue: (r.venue as "dex" | "cex") || "dex",
    chain: r.chain,
    address: r.address,
    symbol: r.symbol,
    name: r.name,
    createdAt: r.createdAt,
  };
}

export async function listWatchlist(userId: string): Promise<WatchItem[]> {
  const rows = await db
    .select()
    .from(watchlist)
    .where(eq(watchlist.userId, userId))
    .orderBy(desc(watchlist.createdAt));
  return rows.map(rowToItem);
}

export async function addWatchItem(
  userId: string,
  input: {
    venue?: "dex" | "cex";
    chain?: string | null;
    address?: string | null;
    symbol: string;
    name?: string | null;
  }
): Promise<WatchItem | { error: string }> {
  const symbol = input.symbol.trim().toUpperCase();
  if (!symbol) return { error: "缺少 symbol" };

  const venue = input.venue || (input.address ? "dex" : "cex");
  const existingRows = await db
    .select()
    .from(watchlist)
    .where(eq(watchlist.userId, userId));

  const existing = existingRows.find((r) => {
    if (venue === "dex" && input.address) {
      return r.address === input.address && r.chain === (input.chain || "");
    }
    return r.symbol.toUpperCase() === symbol;
  });
  if (existing) return rowToItem(existing);

  const [row] = await db
    .insert(watchlist)
    .values({
      userId,
      venue,
      chain: input.chain || null,
      address: input.address || null,
      symbol,
      name: input.name || null,
      createdAt: Date.now(),
    })
    .returning();
  return rowToItem(row);
}

export async function removeWatchItem(userId: string, id: number): Promise<boolean> {
  const result = await db
    .delete(watchlist)
    .where(and(eq(watchlist.id, id), eq(watchlist.userId, userId)))
    .returning({ id: watchlist.id });
  return result.length > 0;
}
