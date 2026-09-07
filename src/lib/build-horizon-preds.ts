import type { DexScreenerPair } from "./types";
import { type PredictInput, predictHorizons, type HorizonPrediction } from "./horizon-predict";
import { ALL_HORIZONS } from "./checkpoint-horizons";

/** Build multi-horizon predictions from common report / analysis fields. */
export function buildHorizonPredictions(opts: {
  structureScore: number | null;
  pair?: DexScreenerPair | null;
  riskVerdict?: "safe" | "caution" | "high_risk" | null;
  rsi14?: number | null;
  macdHist?: number | null;
  trend?: "up" | "down" | "sideways" | null;
}): HorizonPrediction[] {
  const pair = opts.pair;
  const input: PredictInput = {
    structureScore: opts.structureScore,
    change5m: pair?.priceChange?.m5 ?? null,
    change1h: pair?.priceChange?.h1 ?? null,
    change6h: pair?.priceChange?.h6 ?? null,
    change24h: pair?.priceChange?.h24 ?? null,
    buys1h: pair?.txns?.h1?.buys ?? null,
    sells1h: pair?.txns?.h1?.sells ?? null,
    buys24h: pair?.txns?.h24?.buys ?? null,
    sells24h: pair?.txns?.h24?.sells ?? null,
    volume24h: pair?.volume?.h24 ?? null,
    liquidity: pair?.liquidity?.usd ?? null,
    rsi14: opts.rsi14 ?? null,
    macdHist: opts.macdHist ?? null,
    trend: opts.trend ?? null,
    riskVerdict: opts.riskVerdict ?? null,
  };
  return predictHorizons(input, ALL_HORIZONS);
}
