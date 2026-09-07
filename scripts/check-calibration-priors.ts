/**
 * Sanity-check that DEFAULT_MODEL encodes the measured direction:
 * overheated chase-top features score LOWER than calm/backed features.
 *   npx tsx scripts/check-calibration-priors.ts
 */
import { calibratedScore, DEFAULT_MODEL, type TrendingFeatures } from "../src/lib/trending-features";

function base(): TrendingFeatures {
  return {
    turnover: 1.2,
    buySellRatio: 1.1,
    athChangePct: -50,
    change5m: 1,
    change1h: 3,
    change24h: 8,
    mcFdvRatio: 0.7,
    liqToMc: 0.08,
    liquidity: 200_000,
    exchangeCount: 6,
    onBinance: true,
    onCoinbase: false,
    socialSize: 40_000,
  };
}

const calm = calibratedScore(base(), DEFAULT_MODEL);
const chase = calibratedScore(
  {
    ...base(),
    turnover: 25,
    buySellRatio: 4,
    athChangePct: -5,
    change5m: -8,
    change1h: 40,
    change24h: 120,
    mcFdvRatio: 0.15,
    liqToMc: 0.01,
    liquidity: 8_000,
    exchangeCount: 0,
    onBinance: false,
    socialSize: 200,
  },
  DEFAULT_MODEL
);

console.log(`calm(backed)=${calm}  chase(top)=${chase}`);
if (!(chase < calm - 15)) {
  console.error("FAIL: chase-top should score materially below calm/backed");
  process.exit(1);
}
console.log("OK: priors push chase-top downward");
