/** Shared horizon constants — safe for client components (no Node/fs). */

export type Horizon =
  | "5m"
  | "10m"
  | "30m"
  | "1h"
  | "3h"
  | "6h"
  | "12h"
  | "24h"
  | "3d"
  | "7d";

export type PredDirection = "up" | "down" | "flat";

/** Band for flat / direction correctness (±5%). */
export const PRED_FLAT_BAND_PCT = 5;

export const HORIZON_MS: Record<Horizon, number> = {
  "5m": 5 * 60_000,
  "10m": 10 * 60_000,
  "30m": 30 * 60_000,
  "1h": 3600_000,
  "3h": 3 * 3600_000,
  "6h": 6 * 3600_000,
  "12h": 12 * 3600_000,
  "24h": 24 * 3600_000,
  "3d": 3 * 86400_000,
  "7d": 7 * 86400_000,
};

export const ALL_HORIZONS: Horizon[] = [
  "5m",
  "10m",
  "30m",
  "1h",
  "3h",
  "6h",
  "12h",
  "24h",
  "3d",
  "7d",
];

/** Unified template for trending / newlisting / manual (user query). */
export const HORIZONS_BY_CATEGORY: Record<string, Horizon[]> = {
  trending: ALL_HORIZONS,
  newlisting: ALL_HORIZONS,
  manual: ALL_HORIZONS,
};

export const HZ_LABEL: Record<string, string> = {
  "5m": "5分",
  "10m": "10分",
  "30m": "30分",
  "1h": "1时",
  "3h": "3时",
  "6h": "6时",
  "12h": "12时",
  "24h": "24时",
  "3d": "3天",
  "7d": "7天",
};

/** Direction correctness vs realized price change (±5% band). */
export function judgeDirection(pred: PredDirection | null | undefined, pricePct: number): boolean {
  const p = pred || "flat";
  if (p === "up") return pricePct >= PRED_FLAT_BAND_PCT;
  if (p === "down") return pricePct <= -PRED_FLAT_BAND_PCT;
  return Math.abs(pricePct) < PRED_FLAT_BAND_PCT;
}
