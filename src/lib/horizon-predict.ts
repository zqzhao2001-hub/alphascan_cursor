/**
 * Multi-horizon direction prediction (up / down / flat).
 * Short horizons lean on tape/momentum; long horizons lean on structure score.
 */
import {
  type Horizon,
  type PredDirection,
  ALL_HORIZONS,
  PRED_FLAT_BAND_PCT,
} from "./checkpoint-horizons";

export interface HorizonPrediction {
  horizon: Horizon;
  direction: PredDirection;
  confidence: number; // 0-100
  rationale: string;
}

export interface PredictInput {
  /** Structural / final-state score 0-100 (calibrated or risk or overall). */
  structureScore: number | null;
  change5m?: number | null;
  change1h?: number | null;
  change6h?: number | null;
  change24h?: number | null;
  buys1h?: number | null;
  sells1h?: number | null;
  buys24h?: number | null;
  sells24h?: number | null;
  volume24h?: number | null;
  liquidity?: number | null;
  rsi14?: number | null;
  macdHist?: number | null;
  trend?: "up" | "down" | "sideways" | null;
  /** newlisting risk: safe boosts long flat/up; high_risk pushes down. */
  riskVerdict?: "safe" | "caution" | "high_risk" | null;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

function bsRatio(buys?: number | null, sells?: number | null): number | null {
  if (buys == null || sells == null || sells <= 0) return null;
  return buys / sells;
}

/** Map a continuous "edge" score to direction. */
function edgeToDirection(edge: number): PredDirection {
  if (edge >= 0.35) return "up";
  if (edge <= -0.35) return "down";
  return "flat";
}

function horizonWeights(h: Horizon): { tape: number; structure: number } {
  switch (h) {
    case "5m":
    case "10m":
      return { tape: 0.9, structure: 0.1 };
    case "30m":
    case "1h":
      return { tape: 0.8, structure: 0.2 };
    case "3h":
    case "6h":
      return { tape: 0.65, structure: 0.35 };
    case "12h":
    case "24h":
      return { tape: 0.45, structure: 0.55 };
    case "3d":
      return { tape: 0.3, structure: 0.7 };
    case "7d":
      return { tape: 0.2, structure: 0.8 };
  }
}

function tapeEdge(input: PredictInput, h: Horizon): { edge: number; notes: string[] } {
  const notes: string[] = [];
  let edge = 0;
  let n = 0;

  const short = h === "5m" || h === "10m" || h === "30m";
  const c5 = input.change5m;
  const c1 = input.change1h;
  const c6 = input.change6h;
  const c24 = input.change24h;

  if (short && c5 != null) {
    edge += clamp(c5 / 8, -1.5, 1.5);
    n++;
    notes.push(`5m ${c5 >= 0 ? "+" : ""}${c5.toFixed(1)}%`);
  }
  if (c1 != null && (short || h === "1h" || h === "3h")) {
    edge += clamp(c1 / 15, -1.5, 1.5);
    n++;
    notes.push(`1h ${c1 >= 0 ? "+" : ""}${c1.toFixed(1)}%`);
  }
  if (c6 != null && ["3h", "6h", "12h", "24h"].includes(h)) {
    edge += clamp(c6 / 25, -1.2, 1.2) * 0.8;
    n++;
  }
  if (c24 != null && ["12h", "24h", "3d", "7d"].includes(h)) {
    edge += clamp(c24 / 40, -1, 1) * 0.6;
    n++;
  }

  const r1 = bsRatio(input.buys1h, input.sells1h);
  if (r1 != null && (short || h === "1h" || h === "3h")) {
    edge += clamp((r1 - 1) / 1.5, -1, 1);
    n++;
    notes.push(`买/卖 ${r1.toFixed(2)}`);
  }
  const r24 = bsRatio(input.buys24h, input.sells24h);
  if (r24 != null && ["6h", "12h", "24h", "3d"].includes(h)) {
    edge += clamp((r24 - 1) / 2, -0.8, 0.8);
    n++;
  }

  if (input.rsi14 != null) {
    if (input.rsi14 >= 70) {
      edge -= 0.5;
      notes.push(`RSI超买 ${input.rsi14.toFixed(0)}`);
    } else if (input.rsi14 <= 30) {
      edge += 0.35;
      notes.push(`RSI超卖 ${input.rsi14.toFixed(0)}`);
    }
    n++;
  }
  if (input.macdHist != null) {
    edge += clamp(input.macdHist > 0 ? 0.25 : -0.25, -0.4, 0.4);
    n++;
  }
  if (input.trend === "up") edge += 0.2;
  if (input.trend === "down") edge -= 0.2;

  // Exhaustion: big 24h pump + negative 1h
  if (c24 != null && c1 != null && c24 > 40 && c1 < -5 && !short) {
    edge -= 0.6;
    notes.push("冲高回落");
  }

  const avg = n > 0 ? edge / Math.max(n * 0.55, 1) : 0;
  return { edge: clamp(avg, -2, 2), notes };
}

function structureEdge(input: PredictInput): { edge: number; notes: string[] } {
  const notes: string[] = [];
  let edge = 0;
  const s = input.structureScore;
  if (s != null) {
    // 50 = neutral, >65 lean up/flat-healthy, <40 lean down
    edge = clamp((s - 50) / 35, -1.5, 1.5);
    notes.push(`结构分 ${s}`);
  }
  if (input.riskVerdict === "high_risk") {
    edge -= 0.9;
    notes.push("高危排雷");
  } else if (input.riskVerdict === "safe") {
    edge += 0.25;
  } else if (input.riskVerdict === "caution") {
    edge -= 0.15;
  }
  const liq = input.liquidity;
  const vol = input.volume24h;
  if (liq != null && liq < 10000) {
    edge -= 0.35;
    notes.push("浅池");
  }
  if (vol != null && liq != null && liq > 0) {
    const t = vol / liq;
    if (t >= 20) {
      edge -= 0.4;
      notes.push("异常换手");
    }
  }
  return { edge: clamp(edge, -2, 2), notes };
}

export function predictHorizons(input: PredictInput, horizons: Horizon[] = ALL_HORIZONS): HorizonPrediction[] {
  const struct = structureEdge(input);
  return horizons.map((horizon) => {
    const w = horizonWeights(horizon);
    const tape = tapeEdge(input, horizon);
    const combined = w.tape * tape.edge + w.structure * struct.edge;
    const direction = edgeToDirection(combined);
    const confidence = Math.round(clamp(35 + Math.abs(combined) * 28, 35, 92));
    const bits = [...tape.notes.slice(0, 2), ...struct.notes.slice(0, 1)];
    const rationale =
      bits.length > 0
        ? `${direction === "up" ? "偏多" : direction === "down" ? "偏空" : "震荡"}；${bits.join("；")}`
        : `${direction === "up" ? "偏多" : direction === "down" ? "偏空" : "震荡"}（信号弱）`;
    return { horizon, direction, confidence, rationale };
  });
}

export function predLabel(d: PredDirection): string {
  return d === "up" ? "涨" : d === "down" ? "跌" : "平";
}

export { PRED_FLAT_BAND_PCT };
