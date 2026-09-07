/**
 * Persist + train the trending calibration model.
 *
 * Storage: single row in kv_meta (key = MODEL_KEY) holding the JSON model.
 * Training: L2-regularized logistic regression via batch gradient descent on
 * historical (features, label) pairs, where label = "held up at the horizon".
 *
 * Guardrails:
 *  - Requires a minimum sample count; below it we keep DEFAULT_MODEL (priors).
 *  - L2 pulls weights toward the priors, so small datasets degrade gracefully.
 */
import { db } from "./db";
import { kvMeta, trackRecords, trackCheckpoints } from "./db/schema";
import { and, eq, isNotNull } from "drizzle-orm";
import {
  FEATURE_KEYS,
  DEFAULT_MODEL,
  DEFAULT_WEIGHTS,
  toVector,
  type CalibrationModel,
  type FeatureKey,
  type TrendingFeatures,
} from "./trending-features";

const MODEL_KEY = "trending_calibration_model_v1";
const MIN_SAMPLES = 40;
const TRAIN_HORIZON = "24h";
/** A prediction "held up" if price didn't crash past this at the horizon. */
const HOLD_THRESHOLD_PCT = -20;

export async function loadModel(): Promise<CalibrationModel> {
  try {
    const rows = await db.select().from(kvMeta).where(eq(kvMeta.key, MODEL_KEY)).limit(1);
    if (rows.length === 0) return DEFAULT_MODEL;
    const parsed = JSON.parse(rows[0].value) as CalibrationModel;
    if (!parsed?.weights) return DEFAULT_MODEL;
    // Backfill any missing keys from defaults (forward-compatible).
    for (const k of FEATURE_KEYS) if (parsed.weights[k] == null) parsed.weights[k] = DEFAULT_WEIGHTS[k];
    return parsed;
  } catch {
    return DEFAULT_MODEL;
  }
}

async function saveModel(model: CalibrationModel): Promise<void> {
  const value = JSON.stringify(model);
  await db
    .insert(kvMeta)
    .values({ key: MODEL_KEY, value })
    .onConflictDoUpdate({ target: kvMeta.key, set: { value } });
}

interface Sample {
  x: Record<FeatureKey, number>;
  y: number; // 1 = held up, 0 = crashed
}

/** Pull labeled samples: records with stored features + a verified checkpoint. */
async function collectSamples(horizon: string): Promise<Sample[]> {
  const recs = await db
    .select()
    .from(trackRecords)
    .where(and(eq(trackRecords.category, "trending"), isNotNull(trackRecords.features)));
  if (recs.length === 0) return [];

  const cps = await db
    .select()
    .from(trackCheckpoints)
    .where(and(eq(trackCheckpoints.category, "trending"), eq(trackCheckpoints.horizon, horizon)));
  const pctByRecord = new Map<string, number>();
  for (const c of cps) {
    if (c.checkedAt == null || c.priceChangePct == null) continue;
    pctByRecord.set(c.recordId, c.priceChangePct);
  }

  const samples: Sample[] = [];
  for (const r of recs) {
    const pct = pctByRecord.get(r.id);
    if (pct == null || !r.features) continue;
    let f: TrendingFeatures;
    try {
      f = JSON.parse(r.features) as TrendingFeatures;
    } catch {
      continue;
    }
    samples.push({ x: toVector(f), y: pct > HOLD_THRESHOLD_PCT ? 1 : 0 });
  }
  return samples;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/**
 * Train logistic regression with gradient descent. L2 regularization is applied
 * toward the prior weights so a thin dataset stays close to hand-tuned priors.
 */
export function fitLogistic(
  samples: Sample[],
  opts: { lr?: number; epochs?: number; l2?: number } = {}
): CalibrationModel {
  const lr = opts.lr ?? 0.1;
  const epochs = opts.epochs ?? 500;
  const l2 = opts.l2 ?? 1.0;

  const weights: Record<FeatureKey, number> = { ...DEFAULT_WEIGHTS };
  let bias = DEFAULT_MODEL.bias;
  const n = samples.length;

  for (let epoch = 0; epoch < epochs; epoch++) {
    const grad: Record<FeatureKey, number> = Object.fromEntries(
      FEATURE_KEYS.map((k) => [k, 0])
    ) as Record<FeatureKey, number>;
    let gBias = 0;
    for (const s of samples) {
      let z = bias;
      for (const k of FEATURE_KEYS) z += weights[k] * s.x[k];
      const err = sigmoid(z) - s.y;
      gBias += err;
      for (const k of FEATURE_KEYS) grad[k] += err * s.x[k];
    }
    bias -= lr * (gBias / n);
    for (const k of FEATURE_KEYS) {
      // L2 toward the prior (DEFAULT_WEIGHTS), not toward zero.
      const reg = l2 * (weights[k] - DEFAULT_WEIGHTS[k]);
      weights[k] -= lr * (grad[k] / n + reg / n);
    }
  }

  return { bias, weights, trainedAt: Date.now(), samples: n, horizon: TRAIN_HORIZON };
}

export interface TrainResult {
  trained: boolean;
  samples: number;
  reason?: string;
  accuracyBefore?: number;
  accuracyAfter?: number;
}

/** Refit the model from history and persist if it improves in-sample accuracy. */
export async function retrainCalibration(): Promise<TrainResult> {
  const samples = await collectSamples(TRAIN_HORIZON);
  if (samples.length < MIN_SAMPLES) {
    return { trained: false, samples: samples.length, reason: `need >= ${MIN_SAMPLES} labeled samples` };
  }

  const prior = await loadModel();
  const evalAcc = (m: CalibrationModel) => {
    let ok = 0;
    for (const s of samples) {
      let z = m.bias;
      for (const k of FEATURE_KEYS) z += (m.weights[k] ?? 0) * s.x[k];
      const pred = sigmoid(z) >= 0.5 ? 1 : 0;
      if (pred === s.y) ok++;
    }
    return ok / samples.length;
  };

  const fitted = fitLogistic(samples);
  const accBefore = evalAcc(prior);
  const accAfter = evalAcc(fitted);
  // Only persist if the fit does not regress vs the current model (guards overfitting).
  if (accAfter + 0.005 < accBefore) {
    return {
      trained: false,
      samples: samples.length,
      reason: "fitted model worse than current; kept previous",
      accuracyBefore: Math.round(accBefore * 100),
      accuracyAfter: Math.round(accAfter * 100),
    };
  }
  await saveModel(fitted);
  return {
    trained: true,
    samples: samples.length,
    accuracyBefore: Math.round(accBefore * 100),
    accuracyAfter: Math.round(accAfter * 100),
  };
}
