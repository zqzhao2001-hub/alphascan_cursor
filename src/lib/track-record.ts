import { db } from "./db";
import { trackRecords, type TrackRecordRow } from "./db/schema";
import { and, desc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { resolveTagsForRecord, type TokenTag } from "./token-tags";

export interface TrackRecord {
  id: string;
  address: string;
  chain: string;
  symbol: string;
  name: string;
  analyzedAt: number;
  priceAtAnalysis: number;
  overallScore: number;
  overallVerdict: "red" | "yellow" | "green";
  vetoed: boolean;
  checkedAt?: number;
  priceAtCheck?: number;
  priceChangePct?: number;
  outcome?: "rugged" | "crashed" | "declined" | "stable" | "pumped";
  prediction_correct?: boolean;
  category?: "manual" | "trending" | "newlisting";
  ageTier?: "d1" | "d3" | "d7" | null;
  source?: string | null;
  riskVerdict?: "safe" | "caution" | "high_risk" | null;
  tags?: TokenTag[];
  /** On-chain listing / pair creation time (ms). */
  listedAt?: number | null;
  /** JSON feature snapshot (trending calibration). */
  features?: string | null;
  /** Data-driven calibrated success probability 0-100. */
  calibratedScore?: number | null;
}

/** Map a DB row to the public TrackRecord shape (nulls -> undefined) */
function rowToRecord(r: TrackRecordRow): TrackRecord {
  const base = {
    id: r.id,
    address: r.address,
    chain: r.chain,
    symbol: r.symbol,
    name: r.name,
    analyzedAt: r.analyzedAt,
    priceAtAnalysis: r.priceAtAnalysis,
    overallScore: r.overallScore,
    overallVerdict: r.overallVerdict as TrackRecord["overallVerdict"],
    vetoed: r.vetoed,
    checkedAt: r.checkedAt ?? undefined,
    priceAtCheck: r.priceAtCheck ?? undefined,
    priceChangePct: r.priceChangePct ?? undefined,
    outcome: (r.outcome as TrackRecord["outcome"]) ?? undefined,
    prediction_correct: r.predictionCorrect ?? undefined,
    category: (r.category as TrackRecord["category"]) ?? "manual",
    ageTier: (r.ageTier as TrackRecord["ageTier"]) ?? null,
    source: r.source ?? null,
    riskVerdict: (r.riskVerdict as TrackRecord["riskVerdict"]) ?? null,
    listedAt: r.listedAt ?? null,
    features: r.features ?? null,
    calibratedScore: r.calibratedScore ?? null,
  };
  return {
    ...base,
    tags: resolveTagsForRecord({
      symbol: base.symbol,
      name: base.name,
      category: base.category,
      ageTier: base.ageTier,
      riskVerdict: base.riskVerdict,
      overallVerdict: base.overallVerdict,
      tagsJson: r.tags,
    }),
  };
}

export interface TrackStats {
  total: number;
  checked: number;
  redCount: number;
  redCorrect: number;
  yellowCount: number;
  yellowCorrect: number;
  greenCount: number;
  greenCorrect: number;
  overallAccuracy: number;
}

/**
 * Daily pool only (trending / newlisting). User picks go to `user_analyses`.
 * Dedupes within the same category for 1h.
 */
export async function addRecord(record: Omit<TrackRecord, "id">): Promise<TrackRecord> {
  const category =
    record.category === "newlisting"
      ? "newlisting"
      : record.category === "manual"
        ? "manual"
        : "trending";
  const cutoff = record.analyzedAt - 3600_000;
  const dupes = await db
    .select()
    .from(trackRecords)
    .where(
      and(
        eq(trackRecords.address, record.address),
        eq(trackRecords.chain, record.chain),
        eq(trackRecords.category, category),
        gte(trackRecords.analyzedAt, cutoff)
      )
    )
    .limit(1);
  if (dupes.length > 0) return rowToRecord(dupes[0]);

  const id = `${record.chain}-${record.address.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const tagsJson = record.tags && record.tags.length > 0 ? JSON.stringify(record.tags) : null;
  const [row] = await db
    .insert(trackRecords)
    .values({
      id,
      address: record.address,
      chain: record.chain,
      symbol: record.symbol,
      name: record.name,
      analyzedAt: record.analyzedAt,
      priceAtAnalysis: record.priceAtAnalysis,
      overallScore: record.overallScore,
      overallVerdict: record.overallVerdict,
      vetoed: record.vetoed,
      category,
      ageTier: record.ageTier ?? null,
      source: record.source ?? null,
      riskVerdict: record.riskVerdict ?? null,
      tags: tagsJson,
      listedAt: record.listedAt ?? null,
      features: record.features ?? null,
      calibratedScore: record.calibratedScore ?? null,
    })
    .returning();
  return rowToRecord(row);
}

/**
 * Set of `chain:address` keys analyzed for a category within the last `hours`.
 * Used by the daily job to skip tokens already covered today (cross-batch dedup).
 */
export async function getRecentlyAnalyzedKeys(
  category: "trending" | "newlisting",
  hours = 24
): Promise<Set<string>> {
  const cutoff = Date.now() - hours * 3600_000;
  const rows = await db
    .select({ address: trackRecords.address, chain: trackRecords.chain })
    .from(trackRecords)
    .where(and(eq(trackRecords.category, category), gte(trackRecords.analyzedAt, cutoff)));
  return new Set(rows.map((r) => `${r.chain}:${r.address.toLowerCase()}`));
}

export async function getPendingChecks(): Promise<TrackRecord[]> {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const rows = await db
    .select()
    .from(trackRecords)
    .where(
      and(
        isNull(trackRecords.checkedAt),
        inArray(trackRecords.category, ["trending", "newlisting", "manual"]),
        gte(trackRecords.analyzedAt, 0)
      )
    );
  return rows.filter((r) => r.analyzedAt <= cutoff).map(rowToRecord);
}

export async function getRecentRecords(limit: number = 50): Promise<TrackRecord[]> {
  const rows = await db
    .select()
    .from(trackRecords)
    .where(inArray(trackRecords.category, ["trending", "newlisting", "manual"]))
    .orderBy(desc(trackRecords.analyzedAt))
    .limit(limit);
  return rows.map(rowToRecord);
}

/** Daily pool records whose analyzedAt falls in [fromMs, toMs). */
export async function getRecordsByRange(fromMs: number, toMs: number, limit = 200): Promise<TrackRecord[]> {
  const rows = await db
    .select()
    .from(trackRecords)
    .where(
      and(
        inArray(trackRecords.category, ["trending", "newlisting", "manual"]),
        gte(trackRecords.analyzedAt, fromMs),
        lt(trackRecords.analyzedAt, toMs)
      )
    )
    .orderBy(desc(trackRecords.analyzedAt))
    .limit(limit);
  return rows.map(rowToRecord);
}

export async function updateRecord(id: string, update: Partial<TrackRecord>): Promise<void> {
  await db
    .update(trackRecords)
    .set({
      checkedAt: update.checkedAt,
      priceAtCheck: update.priceAtCheck,
      priceChangePct: update.priceChangePct,
      outcome: update.outcome,
      predictionCorrect: update.prediction_correct,
    })
    .where(eq(trackRecords.id, id));
}

function classifyOutcome(pricePct: number): TrackRecord["outcome"] {
  if (pricePct <= -90) return "rugged";
  if (pricePct <= -60) return "crashed";
  if (pricePct <= -20) return "declined";
  if (pricePct <= 50) return "stable";
  return "pumped";
}

export function evaluatePrediction(record: TrackRecord, currentPrice: number): Partial<TrackRecord> {
  const pricePct = ((currentPrice - record.priceAtAnalysis) / record.priceAtAnalysis) * 100;
  const outcome = classifyOutcome(pricePct);

  let correct: boolean;
  if (record.category === "newlisting") {
    // 打新 is hazard scanning, not price prediction. "Correct" = the risk call
    // matched reality: high_risk coins that rugged/crashed, or safe coins that
    // didn't blow up. This validates whether risk flags actually predict rugs.
    if (record.riskVerdict === "high_risk") {
      correct = pricePct <= -40;
    } else if (record.riskVerdict === "caution") {
      correct = pricePct > -50 && pricePct < 80;
    } else {
      correct = pricePct > -25;
    }
  } else {
    // trending / manual: price-prediction accuracy against the traffic-light verdict
    if (record.overallVerdict === "red") {
      correct = pricePct <= -30;
    } else if (record.overallVerdict === "yellow") {
      correct = pricePct > -60 && pricePct < 100;
    } else {
      correct = pricePct > -20;
    }
  }

  return {
    checkedAt: Date.now(),
    priceAtCheck: currentPrice,
    priceChangePct: Math.round(pricePct * 10) / 10,
    outcome,
    prediction_correct: correct,
  };
}

export async function calcStats(category?: "trending" | "newlisting"): Promise<TrackStats> {
  const allRows = category
    ? await db.select().from(trackRecords).where(eq(trackRecords.category, category))
    : await db
        .select()
        .from(trackRecords)
        .where(inArray(trackRecords.category, ["trending", "newlisting"]));
  const checked = allRows.filter((r) => r.checkedAt != null);

  const byVerdict = (v: string) => checked.filter((r) => r.overallVerdict === v);
  const redRecords = byVerdict("red");
  const yellowRecords = byVerdict("yellow");
  const greenRecords = byVerdict("green");

  const redCorrect = redRecords.filter((r) => r.predictionCorrect).length;
  const yellowCorrect = yellowRecords.filter((r) => r.predictionCorrect).length;
  const greenCorrect = greenRecords.filter((r) => r.predictionCorrect).length;

  const totalCorrect = redCorrect + yellowCorrect + greenCorrect;

  return {
    total: allRows.length,
    checked: checked.length,
    redCount: redRecords.length,
    redCorrect,
    yellowCount: yellowRecords.length,
    yellowCorrect,
    greenCount: greenRecords.length,
    greenCorrect,
    overallAccuracy: checked.length > 0 ? Math.round((totalCorrect / checked.length) * 100) : 0,
  };
}

export interface NewListingTierStat {
  tier: "d1" | "d3" | "d7";
  total: number;
  checked: number;
  ruggedOrCrashed: number; // how many actually blew up (outcome rugged/crashed)
  accuracy: number; // risk-call accuracy for this tier
}

export interface NewListingStats {
  total: number;
  checked: number;
  accuracy: number; // overall 打新 risk-call accuracy
  highRiskCount: number;
  highRiskRugged: number; // of flagged high_risk, how many rugged/crashed (precision)
  tiers: NewListingTierStat[];
}

export async function calcNewListingStats(): Promise<NewListingStats> {
  const rows = await db
    .select()
    .from(trackRecords)
    .where(eq(trackRecords.category, "newlisting"));
  const checked = rows.filter((r) => r.checkedAt != null);
  const correct = checked.filter((r) => r.predictionCorrect).length;

  const highRisk = rows.filter((r) => r.riskVerdict === "high_risk");
  const highRiskChecked = highRisk.filter((r) => r.checkedAt != null);
  const highRiskRugged = highRiskChecked.filter(
    (r) => r.outcome === "rugged" || r.outcome === "crashed"
  ).length;

  const tiers = (["d1", "d3", "d7"] as const).map((tier) => {
    const tr = rows.filter((r) => r.ageTier === tier);
    const trChecked = tr.filter((r) => r.checkedAt != null);
    const trCorrect = trChecked.filter((r) => r.predictionCorrect).length;
    const trRugged = trChecked.filter(
      (r) => r.outcome === "rugged" || r.outcome === "crashed"
    ).length;
    return {
      tier,
      total: tr.length,
      checked: trChecked.length,
      ruggedOrCrashed: trRugged,
      accuracy: trChecked.length > 0 ? Math.round((trCorrect / trChecked.length) * 100) : 0,
    };
  });

  return {
    total: rows.length,
    checked: checked.length,
    accuracy: checked.length > 0 ? Math.round((correct / checked.length) * 100) : 0,
    highRiskCount: highRisk.length,
    highRiskRugged,
    tiers,
  };
}
