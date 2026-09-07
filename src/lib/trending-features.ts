/**
 * Trending feature snapshot + data-driven calibration.
 *
 * Motivation: the hand-tuned `authenticityScore` correlated NEGATIVELY with
 * realized 24h/3d price change (high scores were chasing-the-top signals).
 * Instead of re-tuning traffic lights by hand, we:
 *   1. Snapshot the raw numeric features at analysis time (persisted).
 *   2. Learn a logistic model (feature -> P(held up)) from historical
 *      checkpoints, refit periodically and cached in kv_meta.
 *   3. Emit a calibrated 0-100 probability that is monotonic in real outcomes.
 *
 * Until enough labeled samples exist, DEFAULT_WEIGHTS encode the directional
 * priors we already measured (momentum/ATH/turnover extremes => downside).
 *
 * schemaVersion 2 adds absolute market fields, txn counts, factor scores, and
 * model metadata for offline training exports. Older v1 rows still load.
 */

/** Raw numeric features captured at analysis time. All standardized later. */
export interface TrendingFeatures {
  /** Absent on legacy rows (= v1). */
  schemaVersion?: 1 | 2;
  // --- core (v1, used by online logistic model) ---
  turnover: number | null; // vol24h / liquidity
  buySellRatio: number | null; // buys24h / sells24h
  athChangePct: number | null; // distance to ATH (neg = below)
  change5m: number | null;
  change1h: number | null;
  change24h: number | null;
  mcFdvRatio: number | null; // circulating / FDV
  liqToMc: number | null; // liquidity / marketCap
  liquidity: number | null;
  exchangeCount: number | null;
  onBinance: boolean;
  onCoinbase: boolean;
  socialSize: number | null; // twitter + telegram
  // --- expanded (v2, for offline training) ---
  price?: number | null;
  volume24h?: number | null;
  marketCap?: number | null;
  fdv?: number | null;
  buys24h?: number | null;
  sells24h?: number | null;
  change7d?: number | null;
  change30d?: number | null;
  twitterFollowers?: number | null;
  telegramUsers?: number | null;
  authenticityScore?: number | null;
  factorAuthenticity?: number | null;
  factorTrendStage?: number | null;
  factorCapital?: number | null;
  factorRiskFloor?: number | null;
  stageLabel?: string | null;
  source?: string | null;
  cgId?: string | null;
  modelHorizon?: string | null;
  modelSamples?: number | null;
  modelTrainedAt?: number | null;
}

/** Feature keys fed to the linear model, in fixed order. */
export const FEATURE_KEYS = [
  "logTurnover",
  "turnoverExtreme",
  "buySellDev",
  "athProximity",
  "mom5m",
  "mom1h",
  "mom24hHot",
  "mcFdvRatio",
  "logLiqToMc",
  "logLiquidity",
  "exchangeCoverage",
  "cexBacked",
  "logSocial",
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

export interface CalibrationModel {
  bias: number;
  weights: Record<FeatureKey, number>;
  /** Metadata for observability. */
  trainedAt: number;
  samples: number;
  horizon: string; // which horizon the model was trained on
}

const ln = (x: number) => Math.log(Math.max(x, 1e-9));
const clampNum = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/**
 * Map raw features to the standardized model input vector. Each transform is
 * chosen so the value is roughly centered/scaled to [-3, 3].
 */
export function toVector(f: TrendingFeatures): Record<FeatureKey, number> {
  const turnover = f.turnover ?? 0;
  const bs = f.buySellRatio ?? 1;
  const ath = f.athChangePct; // negative below ATH
  return {
    // Some turnover is healthy; log-scaled around ~1x.
    logTurnover: clampNum(ln(turnover + 0.01) - ln(1), -3, 3),
    // Extreme turnover (wash / blow-off) is bad: 1 when >8x.
    turnoverExtreme: turnover > 8 ? clampNum((turnover - 8) / 12, 0, 1) : 0,
    // Deviation of buy/sell from balanced; big buy skew = pump risk.
    buySellDev: clampNum(bs - 1, -1, 3),
    // Proximity to ATH in [0,1]: near ATH (=> chasing top) is risky.
    athProximity: ath == null ? 0 : clampNum(1 + ath / 100, 0, 1),
    mom5m: clampNum((f.change5m ?? 0) / 20, -3, 3),
    mom1h: clampNum((f.change1h ?? 0) / 40, -3, 3),
    // 24h already-hot: only the positive, overheated part.
    mom24hHot: clampNum((f.change24h ?? 0) / 60, -1, 3),
    mcFdvRatio: clampNum(f.mcFdvRatio ?? 0.5, 0, 1),
    logLiqToMc: clampNum(ln((f.liqToMc ?? 0.02) + 1e-4) - ln(0.05), -3, 3),
    logLiquidity: clampNum(ln((f.liquidity ?? 0) + 1) - ln(50000), -3, 3),
    exchangeCoverage: clampNum((f.exchangeCount ?? 0) / 10, 0, 2),
    cexBacked: f.onBinance ? 1 : f.onCoinbase ? 0.6 : 0,
    logSocial: clampNum(ln((f.socialSize ?? 0) + 1) - ln(5000), -3, 3),
  };
}

/**
 * Directional priors from the measured backtest (before enough data to train):
 * near-ATH, overheated 24h, extreme turnover, buy-skew => downside; liquidity,
 * CEX backing, healthy mc/fdv, social => upside. Sign convention: positive
 * weight raises P(held up).
 */
export const DEFAULT_WEIGHTS: Record<FeatureKey, number> = {
  logTurnover: 0.15,
  turnoverExtreme: -0.9,
  buySellDev: -0.35,
  athProximity: -1.1,
  mom5m: -0.1,
  mom1h: -0.15,
  mom24hHot: -0.8,
  mcFdvRatio: 0.5,
  logLiqToMc: 0.4,
  logLiquidity: 0.55,
  exchangeCoverage: 0.35,
  cexBacked: 0.7,
  logSocial: 0.25,
};

export const DEFAULT_MODEL: CalibrationModel = {
  bias: 0.2, // base rate slightly above even
  weights: DEFAULT_WEIGHTS,
  trainedAt: 0,
  samples: 0,
  horizon: "24h",
};

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Calibrated probability [0,1] that the token holds up (does not crash). */
export function calibratedProbability(
  f: TrendingFeatures,
  model: CalibrationModel = DEFAULT_MODEL
): number {
  const v = toVector(f);
  let z = model.bias;
  for (const k of FEATURE_KEYS) z += (model.weights[k] ?? 0) * v[k];
  return sigmoid(z);
}

/** Convenience: 0-100 integer calibrated score. */
export function calibratedScore(
  f: TrendingFeatures,
  model: CalibrationModel = DEFAULT_MODEL
): number {
  return Math.round(calibratedProbability(f, model) * 100);
}
