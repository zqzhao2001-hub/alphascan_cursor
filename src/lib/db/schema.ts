import { pgTable, text, doublePrecision, integer, boolean, bigint, serial, index } from "drizzle-orm/pg-core";

/**
 * 日常池：定时任务的热门币 / 打新币。
 * 与用户查询完全隔离；命中率、checkpoints 只看这里。
 * 表名沿用 track_records（已有数据与 checkpoints 外键语义）。
 */
export const trackRecords = pgTable(
  "track_records",
  {
    id: text("id").primaryKey(),
    address: text("address").notNull(),
    chain: text("chain").notNull(),
    symbol: text("symbol").notNull(),
    name: text("name").notNull(),
    analyzedAt: bigint("analyzed_at", { mode: "number" }).notNull(),
    priceAtAnalysis: doublePrecision("price_at_analysis").notNull(),
    overallScore: integer("overall_score").notNull(),
    overallVerdict: text("overall_verdict").notNull(), // red | yellow | green
    vetoed: boolean("vetoed").notNull().default(false),
    checkedAt: bigint("checked_at", { mode: "number" }),
    priceAtCheck: doublePrecision("price_at_check"),
    priceChangePct: doublePrecision("price_change_pct"),
    outcome: text("outcome"), // rugged | crashed | declined | stable | pumped
    predictionCorrect: boolean("prediction_correct"),
    category: text("category").notNull().default("trending"), // trending | newlisting
    ageTier: text("age_tier"), // d1 | d3 | d7 | null
    source: text("source"),
    riskVerdict: text("risk_verdict"),
    /** JSON string array of TokenTag labels */
    tags: text("tags"),
    /** On-chain / pair creation time (ms). Used for live relative age. */
    listedAt: bigint("listed_at", { mode: "number" }),
    /** JSON feature snapshot at analysis time (for calibration training). */
    features: text("features"),
    /** Data-driven calibrated success probability 0-100 (null until scored). */
    calibratedScore: integer("calibrated_score"),
  },
  (t) => ({
    analyzedIdx: index("track_analyzed_idx").on(t.analyzedAt),
    addressIdx: index("track_address_idx").on(t.address),
    categoryIdx: index("track_category_idx").on(t.category),
  })
);

/**
 * Per-token comments. Also feeds the global danmu pool.
 */
export const comments = pgTable(
  "comments",
  {
    id: serial("id").primaryKey(),
    address: text("address").notNull(),
    chain: text("chain"),
    symbol: text("symbol"),
    text: text("text").notNull(),
    author: text("author").notNull().default("匿名"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    addressIdx: index("comments_address_idx").on(t.address),
    createdIdx: index("comments_created_idx").on(t.createdAt),
  })
);

/**
 * Token hotness: incremented each time a token is actually analyzed
 * (user opens the report). Powers the live search/hot ranking.
 */
export const tokenHotness = pgTable(
  "token_hotness",
  {
    key: text("key").primaryKey(), // `${chain}:${address}` or `cex:${symbol}`
    address: text("address"),
    chain: text("chain").notNull(),
    symbol: text("symbol").notNull(),
    name: text("name"),
    venue: text("venue").notNull().default("dex"), // dex | cex
    count: integer("count").notNull().default(0),
    lastPrice: doublePrecision("last_price"),
    lastAt: bigint("last_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    countIdx: index("hotness_count_idx").on(t.count),
  })
);

/**
 * Danmu pool: AI-filtered positive/neutral comments, refreshed hourly.
 * Kept small (latest ~50). `seed` marks built-in placeholder items.
 */
export const danmuPool = pgTable(
  "danmu_pool",
  {
    id: serial("id").primaryKey(),
    commentId: integer("comment_id"), // source comment (null for seeds)
    address: text("address"),
    symbol: text("symbol"),
    text: text("text").notNull(),
    sentiment: text("sentiment").notNull().default("neutral"), // positive | neutral
    seed: boolean("seed").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    createdIdx: index("danmu_created_idx").on(t.createdAt),
  })
);

/**
 * Simple key/value for job bookkeeping (e.g. last danmu filter run timestamp).
 */
export const kvMeta = pgTable("kv_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * Multi-horizon verification checkpoints. Each track_record spawns several
 * checkpoints (5m…7d). Each is verified independently as soon as
 * it comes due, so short-horizon predictions get scored within minutes instead
 * of waiting 7 days. Powers both per-horizon accuracy and weighted totals.
 */
export const trackCheckpoints = pgTable(
  "track_checkpoints",
  {
    id: serial("id").primaryKey(),
    recordId: text("record_id").notNull(),
    category: text("category").notNull(), // trending | newlisting | manual
    horizon: text("horizon").notNull(), // 5m | 10m | ... | 7d
    dueAt: bigint("due_at", { mode: "number" }).notNull(),
    checkedAt: bigint("checked_at", { mode: "number" }),
    priceAtCheck: doublePrecision("price_at_check"),
    priceChangePct: doublePrecision("price_change_pct"),
    outcome: text("outcome"),
    correct: boolean("correct"),
    /** Predicted direction at analysis time: up | down | flat */
    predDirection: text("pred_direction"),
    /** 0-100 confidence */
    predConfidence: integer("pred_confidence"),
  },
  (t) => ({
    dueIdx: index("cp_due_idx").on(t.checkedAt, t.dueAt),
    recordIdx: index("cp_record_idx").on(t.recordId),
    catHorizonIdx: index("cp_cat_horizon_idx").on(t.category, t.horizon),
  })
);

export type TrackCheckpointRow = typeof trackCheckpoints.$inferSelect;
export type TrackRecordRow = typeof trackRecords.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
export type TokenHotnessRow = typeof tokenHotness.$inferSelect;
export type DanmuRow = typeof danmuPool.$inferSelect;

/**
 * Auth: email + password accounts. Login requires emailVerifiedAt.
 */
export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    emailVerifiedAt: bigint("email_verified_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    emailIdx: index("users_email_idx").on(t.email),
  })
);

/** Opaque session tokens (cookie holds raw token; DB stores sha256 hash). */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    userIdx: index("sessions_user_idx").on(t.userId),
    tokenIdx: index("sessions_token_idx").on(t.tokenHash),
  })
);

/** One-time email verification / password-reset tokens. */
export const emailTokens = pgTable(
  "email_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    purpose: text("purpose").notNull(), // verify_email | reset_password
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    usedAt: bigint("used_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    userIdx: index("email_tokens_user_idx").on(t.userId),
    tokenIdx: index("email_tokens_token_idx").on(t.tokenHash),
  })
);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;

/** User watchlist / 自选 */
export const watchlist = pgTable(
  "watchlist",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id").notNull(),
    venue: text("venue").notNull().default("dex"), // dex | cex
    chain: text("chain"),
    address: text("address"),
    symbol: text("symbol").notNull(),
    name: text("name"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    userIdx: index("watchlist_user_idx").on(t.userId),
    userSymbolIdx: index("watchlist_user_symbol_idx").on(t.userId, t.symbol),
  })
);

export type WatchlistRow = typeof watchlist.$inferSelect;

/**
 * 全局币池：所有人查过的币去重存一份（含日常任务顺带写入）。
 * key = `chain:address` 或 `cex:SYMBOL`
 */
export const tokenCatalog = pgTable(
  "token_catalog",
  {
    key: text("key").primaryKey(),
    venue: text("venue").notNull().default("dex"), // dex | cex
    chain: text("chain").notNull(),
    address: text("address"),
    symbol: text("symbol").notNull(),
    name: text("name"),
    queryCount: integer("query_count").notNull().default(0),
    lastQueriedAt: bigint("last_queried_at", { mode: "number" }).notNull(),
    lastPrice: doublePrecision("last_price"),
    lastScore: integer("last_score"),
    lastVerdict: text("last_verdict"),
    lastAnalyzedAt: bigint("last_analyzed_at", { mode: "number" }),
  },
  (t) => ({
    countIdx: index("catalog_count_idx").on(t.queryCount),
    queriedIdx: index("catalog_queried_idx").on(t.lastQueriedAt),
  })
);

/**
 * 用户查询记录：谁、何时查了哪个币（指向 token_catalog.key）。
 */
export const userQueries = pgTable(
  "user_queries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    catalogKey: text("catalog_key").notNull(),
    queriedAt: bigint("queried_at", { mode: "number" }).notNull(),
    priceAtQuery: doublePrecision("price_at_query"),
    overallScore: integer("overall_score"),
    overallVerdict: text("overall_verdict"),
    vetoed: boolean("vetoed").notNull().default(false),
  },
  (t) => ({
    userIdx: index("user_queries_user_idx").on(t.userId),
    queriedIdx: index("user_queries_queried_idx").on(t.queriedAt),
    userKeyIdx: index("user_queries_user_key_idx").on(t.userId, t.catalogKey),
  })
);

export type TokenCatalogRow = typeof tokenCatalog.$inferSelect;
export type UserQueryRow = typeof userQueries.$inferSelect;
