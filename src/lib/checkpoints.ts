import { db } from "./db";
import { trackCheckpoints, trackRecords, type TrackCheckpointRow } from "./db/schema";
import { and, eq, isNull, lte, inArray } from "drizzle-orm";
import { fetchCoinGeckoPrice } from "./coingecko";
import { fetchDexScreenerPrice } from "./data-fetcher";
import {
  type Horizon,
  type PredDirection,
  HORIZON_MS,
  HORIZONS_BY_CATEGORY,
  ALL_HORIZONS,
  judgeDirection,
} from "./checkpoint-horizons";
import type { HorizonPrediction } from "./horizon-predict";

export type { Horizon, PredDirection } from "./checkpoint-horizons";
export { HORIZON_MS, HORIZONS_BY_CATEGORY, ALL_HORIZONS, judgeDirection } from "./checkpoint-horizons";

/**
 * Multi-horizon verification. Each track_record gets a checkpoint per horizon;
 * each is scored independently the moment it comes due against the stored
 * direction prediction (±5% band).
 */

const WEIGHTS_A: Record<Horizon, number> = {
  "5m": 0.5,
  "10m": 0.6,
  "30m": 1,
  "1h": 1.2,
  "3h": 1.8,
  "6h": 2.2,
  "12h": 2.6,
  "24h": 3.5,
  "3d": 5,
  "7d": 7,
};
const WEIGHTS_B: Record<Horizon, number> = {
  "5m": 7,
  "10m": 6,
  "30m": 5,
  "1h": 4,
  "3h": 3,
  "6h": 2.5,
  "12h": 2,
  "24h": 1.5,
  "3d": 1,
  "7d": 0.8,
};

export type CheckpointCategory = "trending" | "newlisting" | "manual";

/** Create horizon checkpoints, optionally with per-horizon direction predictions. */
export async function createCheckpoints(
  recordId: string,
  category: CheckpointCategory,
  analyzedAt: number,
  predictions?: HorizonPrediction[]
): Promise<void> {
  const horizons = HORIZONS_BY_CATEGORY[category] || ALL_HORIZONS;
  const predMap = new Map((predictions || []).map((p) => [p.horizon, p]));
  const rows = horizons.map((h) => {
    const p = predMap.get(h);
    return {
      recordId,
      category,
      horizon: h,
      dueAt: analyzedAt + HORIZON_MS[h],
      predDirection: p?.direction ?? null,
      predConfidence: p?.confidence ?? null,
    };
  });
  try {
    await db.insert(trackCheckpoints).values(rows);
  } catch (e) {
    console.warn("[checkpoints] create failed", e);
  }
}

function chainToNetwork(chain: string): string {
  switch (chain) {
    case "solana":
      return "solana";
    case "bsc":
      return "bsc";
    case "base":
      return "base";
    case "arbitrum":
      return "arbitrum-one";
    case "polygon":
      return "polygon-pos";
    default:
      return "eth";
  }
}

function classifyOutcome(pct: number): string {
  if (pct <= -90) return "rugged";
  if (pct <= -60) return "crashed";
  if (pct <= -20) return "declined";
  if (pct <= 50) return "stable";
  return "pumped";
}

/**
 * Prefer direction prediction (±5%). Fallback to legacy traffic-light rules
 * when pred_direction is missing (old rows).
 */
function judgeCheckpoint(
  predDirection: string | null,
  category: string,
  verdict: string,
  riskVerdict: string | null,
  pricePct: number
): boolean {
  if (predDirection === "up" || predDirection === "down" || predDirection === "flat") {
    return judgeDirection(predDirection, pricePct);
  }
  // Legacy fallback
  if (category === "newlisting") {
    if (riskVerdict === "high_risk") return pricePct <= -40;
    if (riskVerdict === "caution") return pricePct > -50 && pricePct < 80;
    return pricePct > -25;
  }
  if (verdict === "red") return pricePct <= -30;
  if (verdict === "yellow") return pricePct > -60 && pricePct < 100;
  return pricePct > -20;
}

export async function verifyDueCheckpoints(limit = 40): Promise<number> {
  const now = Date.now();
  const due = await db
    .select()
    .from(trackCheckpoints)
    .where(and(isNull(trackCheckpoints.checkedAt), lte(trackCheckpoints.dueAt, now)))
    .limit(limit);
  if (due.length === 0) return 0;

  const recordIds = [...new Set(due.map((c) => c.recordId))];
  const records = await db
    .select()
    .from(trackRecords)
    .where(inArray(trackRecords.id, recordIds));
  const recMap = new Map(records.map((r) => [r.id, r]));

  let processed = 0;
  for (const cp of due) {
    const rec = recMap.get(cp.recordId);
    if (!rec) {
      await db.update(trackCheckpoints).set({ checkedAt: now }).where(eq(trackCheckpoints.id, cp.id));
      continue;
    }
    const network = chainToNetwork(rec.chain);
    let price = await fetchCoinGeckoPrice(rec.address, network);
    if (!price || price <= 0) price = await fetchDexScreenerPrice(rec.address);

    let pricePct: number;
    let priceAtCheck: number;
    if (!price || price <= 0) {
      pricePct = -100;
      priceAtCheck = 0;
    } else {
      priceAtCheck = price;
      pricePct =
        rec.priceAtAnalysis > 0
          ? ((price - rec.priceAtAnalysis) / rec.priceAtAnalysis) * 100
          : 0;
    }
    const correct = judgeCheckpoint(
      cp.predDirection,
      rec.category,
      rec.overallVerdict,
      rec.riskVerdict,
      pricePct
    );
    await db
      .update(trackCheckpoints)
      .set({
        checkedAt: now,
        priceAtCheck,
        priceChangePct: Math.round(pricePct * 10) / 10,
        outcome: classifyOutcome(pricePct),
        correct,
      })
      .where(eq(trackCheckpoints.id, cp.id));
    processed++;
  }
  return processed;
}

export interface CheckpointPoint {
  horizon: Horizon;
  dueAt: number;
  checkedAt: number | null;
  priceAtCheck: number | null;
  priceChangePct: number | null;
  correct: boolean | null;
  predDirection: PredDirection | null;
  predConfidence: number | null;
}

/**
 * Per-record checkpoint series (ordered by horizon length), for trend
 * sparklines on the records page. Returns a map of recordId -> points.
 */
export async function getCheckpointsForRecords(
  recordIds: string[]
): Promise<Record<string, CheckpointPoint[]>> {
  if (recordIds.length === 0) return {};
  const rows = await db
    .select()
    .from(trackCheckpoints)
    .where(inArray(trackCheckpoints.recordId, recordIds));

  const order = (h: string) => HORIZON_MS[h as Horizon] ?? 0;
  const map: Record<string, CheckpointPoint[]> = {};
  for (const r of rows) {
    (map[r.recordId] ||= []).push({
      horizon: r.horizon as Horizon,
      dueAt: r.dueAt,
      checkedAt: r.checkedAt,
      priceAtCheck: r.priceAtCheck,
      priceChangePct: r.priceChangePct,
      correct: r.correct,
      predDirection: (r.predDirection as PredDirection) || null,
      predConfidence: r.predConfidence ?? null,
    });
  }
  for (const id of Object.keys(map)) {
    map[id].sort((a, b) => order(a.horizon) - order(b.horizon));
  }
  return map;
}

export interface HorizonStat {
  horizon: Horizon;
  checked: number;
  correct: number;
  pending: number;
  accuracy: number; // %
}

export interface CheckpointStats {
  category: CheckpointCategory;
  horizons: HorizonStat[];
  weightedA: number;
  weightedB: number;
  totalChecked: number;
  totalPending: number;
}

/** Per-horizon accuracy + A/B weighted totals for one category. */
export async function calcCheckpointStats(
  category: CheckpointCategory
): Promise<CheckpointStats> {
  const rows: TrackCheckpointRow[] = await db
    .select()
    .from(trackCheckpoints)
    .where(eq(trackCheckpoints.category, category));

  const horizons = HORIZONS_BY_CATEGORY[category] || ALL_HORIZONS;
  const stats: HorizonStat[] = horizons.map((h) => {
    const hr = rows.filter((r) => r.horizon === h);
    const checkedRows = hr.filter((r) => r.checkedAt != null);
    const correct = checkedRows.filter((r) => r.correct).length;
    return {
      horizon: h,
      checked: checkedRows.length,
      correct,
      pending: hr.length - checkedRows.length,
      accuracy: checkedRows.length > 0 ? Math.round((correct / checkedRows.length) * 100) : 0,
    };
  });

  const weighted = (weights: Record<Horizon, number>): number => {
    let num = 0;
    let den = 0;
    for (const s of stats) {
      if (s.checked === 0) continue;
      const w = weights[s.horizon];
      num += w * s.correct;
      den += w * s.checked;
    }
    return den > 0 ? Math.round((num / den) * 100) : 0;
  };

  return {
    category,
    horizons: stats,
    weightedA: weighted(WEIGHTS_A),
    weightedB: weighted(WEIGHTS_B),
    totalChecked: stats.reduce((a, s) => a + s.checked, 0),
    totalPending: stats.reduce((a, s) => a + s.pending, 0),
  };
}
