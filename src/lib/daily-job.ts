import { discoverTrending, discoverNewListings } from "./discover";
import { analyzeTrending } from "./analyze-trending";
import { analyzeNewListing } from "./analyze-new";
import { addRecord, getRecentlyAnalyzedKeys } from "./track-record";
import { upsertTokenCatalog } from "./token-catalog";
import { createCheckpoints } from "./checkpoints";
import { buildTagsForAnalysis } from "./token-tags";
import { predictHorizons } from "./horizon-predict";

/**
 * Daily job: discover + analyze both pools and persist to daily track_records.
 * Also lightly upserts token_catalog (no queryCount bump).
 */

export interface DailyJobResult {
  startedAt: number;
  finishedAt: number;
  trending: { discovered: number; analyzed: number; failed: number };
  newListing: {
    discovered: number;
    analyzed: number;
    failed: number;
    byTier: Record<string, number>;
    byVerdict: Record<string, number>;
  };
}

// Gentle spacing between per-token analyses to respect upstream rate limits.
const GAP_MS = 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runTrending(limit: number, log: (m: string) => void) {
  const tokens = await discoverTrending(limit);
  log(`[trending] discovered ${tokens.length}`);
  let analyzed = 0;
  let failed = 0;
  for (const t of tokens) {
    if (!t.address) continue;
    try {
      const a = await analyzeTrending({
        chain: t.chain,
        address: t.address,
        symbol: t.symbol,
        name: t.name,
        cgId: t.cgId,
      });
      a.features.source = t.source;
      const preds = predictHorizons({
        structureScore: a.calibratedScore,
        change5m: a.change5m,
        change1h: a.change1h,
        change24h: a.change24h,
        volume24h: a.volume24h,
        liquidity: a.liquidity,
      });
      const featuresPayload = { ...a.features, horizonPredictions: preds };
      const rec = await addRecord({
        address: a.address,
        chain: a.chain,
        symbol: a.symbol,
        name: a.name,
        analyzedAt: Date.now(),
        priceAtAnalysis: a.price ?? 0,
        // Primary score = calibrated P(hold); authenticity kept inside features/factors.
        overallScore: a.calibratedScore,
        overallVerdict: a.verdict,
        vetoed: a.verdict === "red",
        category: "trending",
        source: t.source,
        features: JSON.stringify(featuresPayload),
        calibratedScore: a.calibratedScore,
        tags: buildTagsForAnalysis({
          symbol: a.symbol,
          name: a.name,
          category: "trending",
          overallVerdict: a.verdict,
        }),
      });
      if (a.price && a.price > 0) {
        await createCheckpoints(rec.id, "trending", rec.analyzedAt, preds);
      }
      await upsertTokenCatalog({
        venue: "dex",
        chain: a.chain,
        address: a.address,
        symbol: a.symbol,
        name: a.name,
        price: a.price,
        score: a.calibratedScore,
        verdict: a.verdict,
        analyzedAt: rec.analyzedAt,
        bumpCount: false,
      });
      analyzed++;
      log(`[trending] ${a.symbol} ${a.verdict} cal=${a.calibratedScore} auth=${a.authenticityScore}`);
    } catch (e) {
      failed++;
      log(`[trending] FAIL ${t.symbol}: ${e}`);
    }
    await sleep(GAP_MS);
  }
  return { discovered: tokens.length, analyzed, failed };
}

async function runNewListing(limit: number, log: (m: string) => void) {
  // Over-fetch candidates, then drop any analyzed in the last 24h so repeated
  // daily batches keep finding fresh tokens (cross-batch dedup).
  const seen = await getRecentlyAnalyzedKeys("newlisting", 24);
  const pool = await discoverNewListings(Math.max(limit * 4, 40));
  const tokens = pool
    .filter((t) => t.address && !seen.has(`${t.chain}:${t.address.toLowerCase()}`))
    .slice(0, limit);
  log(`[new] candidates ${pool.length}, after 24h-dedup ${tokens.length} (target ${limit})`);
  let analyzed = 0;
  let failed = 0;
  const byTier: Record<string, number> = { d1: 0, d3: 0, d7: 0 };
  const byVerdict: Record<string, number> = { safe: 0, caution: 0, high_risk: 0 };

  for (const t of tokens) {
    if (!t.address) continue;
    try {
      const a = await analyzeNewListing({
        chain: t.chain,
        address: t.address,
        symbol: t.symbol,
        name: t.name,
        ageTier: t.ageTier,
        price: t.liquidity != null ? null : null,
        liquidity: t.liquidity,
        source: t.source,
        discoverScore: t.discoverScore ?? null,
      });
      const featuresPayload = {
        ...a.features,
        horizonPredictions: predictHorizons({
          structureScore: a.riskScore,
          volume24h: a.features.volume24h,
          liquidity: a.features.liquidity,
          riskVerdict: a.riskVerdict,
        }),
      };
      const preds = featuresPayload.horizonPredictions;
      // Map risk verdict onto the traffic-light field for shared 7-day backtest:
      // high_risk -> red, caution -> yellow, safe -> green.
      const verdict = a.riskVerdict === "high_risk" ? "red" : a.riskVerdict === "caution" ? "yellow" : "green";
      const rec = await addRecord({
        address: a.address,
        chain: a.chain,
        symbol: a.symbol,
        name: a.name,
        analyzedAt: Date.now(),
        priceAtAnalysis: a.price ?? 0,
        overallScore: a.riskScore,
        overallVerdict: verdict,
        vetoed: a.riskVerdict === "high_risk",
        category: "newlisting",
        ageTier: a.ageTier,
        source: t.source,
        riskVerdict: a.riskVerdict,
        listedAt: t.createdTimestamp ? t.createdTimestamp * 1000 : null,
        features: JSON.stringify(featuresPayload),
        calibratedScore: a.riskScore,
        tags: buildTagsForAnalysis({
          symbol: a.symbol,
          name: a.name,
          category: "newlisting",
          ageTier: a.ageTier,
          riskVerdict: a.riskVerdict,
          overallVerdict: verdict,
          checks: a.checks,
          dataSource: a.dataSource,
        }),
      });
      if (a.price && a.price > 0) {
        await createCheckpoints(rec.id, "newlisting", rec.analyzedAt, preds);
      }
      await upsertTokenCatalog({
        venue: "dex",
        chain: a.chain,
        address: a.address,
        symbol: a.symbol,
        name: a.name,
        price: a.price,
        score: a.riskScore,
        verdict,
        analyzedAt: rec.analyzedAt,
        bumpCount: false,
      });
      analyzed++;
      byTier[a.ageTier]++;
      byVerdict[a.riskVerdict]++;
      log(`[new] ${a.symbol} ${a.ageTier} ${a.riskVerdict} ${a.riskScore} disc=${t.discoverScore ?? "-"}`);
    } catch (e) {
      failed++;
      log(`[new] FAIL ${t.symbol}: ${e}`);
    }
    await sleep(GAP_MS);
  }
  return { discovered: tokens.length, analyzed, failed, byTier, byVerdict };
}

export async function runDailyJob(opts?: {
  trendingLimit?: number;
  newLimit?: number;
  onLog?: (m: string) => void;
}): Promise<DailyJobResult> {
  const log = opts?.onLog ?? (() => {});
  const startedAt = Date.now();
  log(`[daily-job] start ${new Date(startedAt).toISOString()}`);

  const trending = await runTrending(opts?.trendingLimit ?? 15, log);
  const newListing = await runNewListing(opts?.newLimit ?? 30, log);

  // Self-improve: refit the calibration model on freshly labeled history.
  try {
    const { retrainCalibration } = await import("./trending-calibration");
    const r = await retrainCalibration();
    log(
      r.trained
        ? `[calibration] retrained on ${r.samples} samples, acc ${r.accuracyBefore}%→${r.accuracyAfter}%`
        : `[calibration] skip: ${r.reason} (${r.samples} samples)`
    );
  } catch (e) {
    log(`[calibration] retrain failed: ${e}`);
  }

  const finishedAt = Date.now();
  log(`[daily-job] done in ${((finishedAt - startedAt) / 1000).toFixed(0)}s`);
  return { startedAt, finishedAt, trending, newListing };
}
