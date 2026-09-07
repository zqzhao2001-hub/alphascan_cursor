import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "./db";
import { tokenCatalog, userQueries, type TokenCatalogRow } from "./db/schema";
import { randomBytes } from "crypto";

export type CatalogUpsertInput = {
  venue?: "dex" | "cex";
  chain: string;
  address?: string | null;
  symbol: string;
  name?: string | null;
  price?: number | null;
  score?: number | null;
  verdict?: string | null;
  analyzedAt?: number | null;
  /** Increment query_count (user/search). Daily job can set false. */
  bumpCount?: boolean;
};

export type UserQueryInput = {
  userId: string;
  catalogKey: string;
  queriedAt?: number;
  priceAtQuery?: number | null;
  overallScore?: number | null;
  overallVerdict?: string | null;
  vetoed?: boolean;
};

export type UserQueryListItem = {
  id: string;
  catalogKey: string;
  queriedAt: number;
  priceAtQuery: number | null;
  overallScore: number | null;
  overallVerdict: string | null;
  vetoed: boolean;
  venue: string;
  chain: string;
  address: string | null;
  symbol: string;
  name: string | null;
};

export function catalogKey(args: {
  venue?: "dex" | "cex";
  chain: string;
  address?: string | null;
  symbol: string;
}): string {
  const venue = args.venue || (args.address ? "dex" : "cex");
  if (venue === "cex") return `cex:${args.symbol.toUpperCase()}`;
  return `${args.chain}:${(args.address || "").toLowerCase()}`;
}

/** Upsert into global token pool. */
export async function upsertTokenCatalog(input: CatalogUpsertInput): Promise<string> {
  const venue = input.venue || (input.address ? "dex" : "cex");
  const key = catalogKey({
    venue,
    chain: input.chain,
    address: input.address,
    symbol: input.symbol,
  });
  const now = input.analyzedAt ?? Date.now();
  const bump = input.bumpCount !== false;

  try {
    await db
      .insert(tokenCatalog)
      .values({
        key,
        venue,
        chain: input.chain,
        address: input.address || null,
        symbol: input.symbol,
        name: input.name || null,
        queryCount: bump ? 1 : 0,
        lastQueriedAt: now,
        lastPrice: input.price ?? null,
        lastScore: input.score ?? null,
        lastVerdict: input.verdict ?? null,
        lastAnalyzedAt: input.analyzedAt ?? now,
      })
      .onConflictDoUpdate({
        target: tokenCatalog.key,
        set: {
          symbol: input.symbol,
          name: input.name ?? sql`${tokenCatalog.name}`,
          queryCount: bump ? sql`${tokenCatalog.queryCount} + 1` : sql`${tokenCatalog.queryCount}`,
          lastQueriedAt: now,
          lastPrice: input.price ?? sql`${tokenCatalog.lastPrice}`,
          lastScore: input.score ?? sql`${tokenCatalog.lastScore}`,
          lastVerdict: input.verdict ?? sql`${tokenCatalog.lastVerdict}`,
          lastAnalyzedAt: input.analyzedAt ?? sql`${tokenCatalog.lastAnalyzedAt}`,
        },
      });
  } catch (e) {
    console.warn("[catalog] upsert failed", e);
  }
  return key;
}

/** Append a personal query row. Dedupes same user+key within 1h. */
export async function addUserQuery(input: UserQueryInput): Promise<void> {
  const queriedAt = input.queriedAt ?? Date.now();
  const cutoff = queriedAt - 3600_000;
  const dupes = await db
    .select({ id: userQueries.id })
    .from(userQueries)
    .where(
      and(
        eq(userQueries.userId, input.userId),
        eq(userQueries.catalogKey, input.catalogKey),
        gte(userQueries.queriedAt, cutoff)
      )
    )
    .limit(1);
  if (dupes[0]) return;

  const id = `q-${randomBytes(8).toString("hex")}`;
  await db.insert(userQueries).values({
    id,
    userId: input.userId,
    catalogKey: input.catalogKey,
    queriedAt,
    priceAtQuery: input.priceAtQuery ?? null,
    overallScore: input.overallScore ?? null,
    overallVerdict: input.overallVerdict ?? null,
    vetoed: input.vetoed ?? false,
  });
}

/** One-shot: upsert catalog (+ optional user query). Never touches daily pool. */
export async function recordUserTokenQuery(args: {
  userId?: string | null;
  venue?: "dex" | "cex";
  chain: string;
  address?: string | null;
  symbol: string;
  name?: string | null;
  price?: number | null;
  score?: number | null;
  verdict?: string | null;
  vetoed?: boolean;
  analyzedAt?: number;
}): Promise<string> {
  const analyzedAt = args.analyzedAt ?? Date.now();
  const key = await upsertTokenCatalog({
    venue: args.venue,
    chain: args.chain,
    address: args.address,
    symbol: args.symbol,
    name: args.name,
    price: args.price,
    score: args.score,
    verdict: args.verdict,
    analyzedAt,
    bumpCount: true,
  });

  if (args.userId) {
    await addUserQuery({
      userId: args.userId,
      catalogKey: key,
      queriedAt: analyzedAt,
      priceAtQuery: args.price,
      overallScore: args.score,
      overallVerdict: args.verdict,
      vetoed: args.vetoed,
    }).catch((e) => console.warn("[catalog] user query failed", e));
  }

  return key;
}

export async function listUserQueries(userId: string, limit = 100): Promise<UserQueryListItem[]> {
  const rows = await db
    .select({
      id: userQueries.id,
      catalogKey: userQueries.catalogKey,
      queriedAt: userQueries.queriedAt,
      priceAtQuery: userQueries.priceAtQuery,
      overallScore: userQueries.overallScore,
      overallVerdict: userQueries.overallVerdict,
      vetoed: userQueries.vetoed,
      venue: tokenCatalog.venue,
      chain: tokenCatalog.chain,
      address: tokenCatalog.address,
      symbol: tokenCatalog.symbol,
      name: tokenCatalog.name,
    })
    .from(userQueries)
    .leftJoin(tokenCatalog, eq(userQueries.catalogKey, tokenCatalog.key))
    .where(eq(userQueries.userId, userId))
    .orderBy(desc(userQueries.queriedAt))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    catalogKey: r.catalogKey,
    queriedAt: r.queriedAt,
    priceAtQuery: r.priceAtQuery,
    overallScore: r.overallScore,
    overallVerdict: r.overallVerdict,
    vetoed: r.vetoed,
    venue: r.venue || "dex",
    chain: r.chain || "",
    address: r.address,
    symbol: r.symbol || r.catalogKey,
    name: r.name,
  }));
}

export async function getCatalogHot(limit = 10): Promise<TokenCatalogRow[]> {
  return db
    .select()
    .from(tokenCatalog)
    .orderBy(desc(tokenCatalog.queryCount), desc(tokenCatalog.lastQueriedAt))
    .limit(limit);
}
