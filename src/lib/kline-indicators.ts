/**
 * Pure OHLCV indicator math for K-line analysis.
 * Candle: [timestampSec, open, high, low, close, volume]
 */

export type Candle = [number, number, number, number, number, number];

export interface TraditionalIndicators {
  ma7: number | null;
  ma25: number | null;
  ma99: number | null;
  ema12: number | null;
  ema26: number | null;
  macd: { dif: number; dea: number; hist: number; signal: "golden" | "death" | "none" } | null;
  rsi14: number | null;
  boll: { upper: number; mid: number; lower: number; pctB: number; bandwidth: number } | null;
  stoch: { k: number; d: number } | null;
  atr14: number | null;
  atrPct: number | null;
  volumeSma20: number | null;
  volumeRatio: number | null;
  recentHigh: number | null;
  recentLow: number | null;
  distToHighPct: number | null;
  distToLowPct: number | null;
  trend: "up" | "down" | "sideways";
  maAlignment: "bull" | "bear" | "mixed" | "unknown";
}

export interface CryptoIndicators {
  liquidityUsd: number | null;
  volume24h: number | null;
  turnover: number | null;
  mcLiqRatio: number | null;
  buySellRatio1h: number | null;
  buySellRatio24h: number | null;
  ageDays: number | null;
  wickBodyRatio: number | null;
  upperWickPct: number | null;
  lowerWickPct: number | null;
  pumpDump1h: number | null;
  pumpDump6h: number | null;
  pumpDump24h: number | null;
  volumePriceDiverged: boolean | null;
  thinPool: boolean;
  newTokenHighRisk: boolean;
  washSuspect: boolean;
  momentumExhausted: boolean | null;
}

export interface IndicatorSignal {
  key: string;
  label: string;
  group: "traditional" | "crypto";
  status: "ok" | "warn" | "danger" | "info";
  value: string;
  detail: string;
}

function closes(c: Candle[]) {
  return c.map((x) => x[4]);
}
function vols(c: Candle[]) {
  return c.map((x) => x[5]);
}

function sma(arr: number[], n: number): number | null {
  if (arr.length < n) return null;
  const slice = arr.slice(-n);
  return slice.reduce((a, b) => a + b, 0) / n;
}

function emaSeries(arr: number[], n: number): number[] {
  if (arr.length === 0) return [];
  const k = 2 / (n + 1);
  const out: number[] = [arr[0]];
  for (let i = 1; i < arr.length; i++) out.push(arr[i] * k + out[i - 1] * (1 - k));
  return out;
}

function rsi(arr: number[], n = 14): number | null {
  if (arr.length < n + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = arr.length - n; i < arr.length; i++) {
    const d = arr[i] - arr[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function atr(candles: Candle[], n = 14): number | null {
  if (candles.length < n + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const [, , h, l, ,] = candles[i];
    const prevC = candles[i - 1][4];
    trs.push(Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC)));
  }
  return sma(trs, n);
}

function stochKd(candles: Candle[], n = 14, dPeriod = 3): { k: number; d: number } | null {
  if (candles.length < n) return null;
  const ks: number[] = [];
  for (let i = n - 1; i < candles.length; i++) {
    const window = candles.slice(i - n + 1, i + 1);
    const high = Math.max(...window.map((c) => c[2]));
    const low = Math.min(...window.map((c) => c[3]));
    const close = candles[i][4];
    ks.push(high === low ? 50 : ((close - low) / (high - low)) * 100);
  }
  const k = ks[ks.length - 1];
  const d = sma(ks, Math.min(dPeriod, ks.length));
  if (d == null) return null;
  return { k, d };
}

function lastWickStats(c: Candle) {
  const [, o, h, l, cl] = c;
  const body = Math.abs(cl - o) || 1e-12;
  const upper = h - Math.max(o, cl);
  const lower = Math.min(o, cl) - l;
  const range = h - l || 1e-12;
  return {
    wickBodyRatio: (upper + lower) / body,
    upperWickPct: upper / range,
    lowerWickPct: lower / range,
  };
}

export function computeTraditional(candles: Candle[]): TraditionalIndicators {
  const c = closes(candles);
  const v = vols(candles);
  const ma7 = sma(c, 7);
  const ma25 = sma(c, 25);
  const ma99 = sma(c, 99);
  const e12 = emaSeries(c, 12);
  const e26 = emaSeries(c, 26);
  const ema12 = e12.length ? e12[e12.length - 1] : null;
  const ema26 = e26.length ? e26[e26.length - 1] : null;

  let macd: TraditionalIndicators["macd"] = null;
  if (e12.length >= 26 && e26.length >= 26) {
    const difArr = e12.map((x, i) => x - e26[i]);
    const deaArr = emaSeries(difArr.slice(25), 9);
    const dif = difArr[difArr.length - 1];
    const dea = deaArr[deaArr.length - 1];
    const hist = dif - dea;
    const prevDif = difArr[difArr.length - 2];
    const prevDea = deaArr.length >= 2 ? deaArr[deaArr.length - 2] : dea;
    let signal: "golden" | "death" | "none" = "none";
    if (prevDif <= prevDea && dif > dea) signal = "golden";
    if (prevDif >= prevDea && dif < dea) signal = "death";
    macd = { dif, dea, hist, signal };
  }

  const rsi14 = rsi(c, 14);
  const mid = sma(c, 20);
  let boll: TraditionalIndicators["boll"] = null;
  if (mid != null && c.length >= 20) {
    const slice = c.slice(-20);
    const variance = slice.reduce((s, x) => s + (x - mid) ** 2, 0) / 20;
    const std = Math.sqrt(variance);
    const upper = mid + 2 * std;
    const lower = mid - 2 * std;
    const last = c[c.length - 1];
    const bandwidth = mid !== 0 ? (upper - lower) / mid : 0;
    const pctB = upper !== lower ? (last - lower) / (upper - lower) : 0.5;
    boll = { upper, mid, lower, pctB, bandwidth };
  }

  const atr14 = atr(candles, 14);
  const last = c[c.length - 1] ?? null;
  const atrPct = atr14 != null && last ? (atr14 / last) * 100 : null;
  const volumeSma20 = sma(v, 20);
  const volumeRatio =
    volumeSma20 && volumeSma20 > 0 && v.length ? v[v.length - 1] / volumeSma20 : null;

  const lookback = Math.min(48, candles.length);
  const window = candles.slice(-lookback);
  const recentHigh = window.length ? Math.max(...window.map((x) => x[2])) : null;
  const recentLow = window.length ? Math.min(...window.map((x) => x[3])) : null;

  let maAlignment: TraditionalIndicators["maAlignment"] = "unknown";
  if (ma7 != null && ma25 != null && ma99 != null) {
    if (ma7 > ma25 && ma25 > ma99) maAlignment = "bull";
    else if (ma7 < ma25 && ma25 < ma99) maAlignment = "bear";
    else maAlignment = "mixed";
  }

  let trend: TraditionalIndicators["trend"] = "sideways";
  if (ma7 != null && ma25 != null) {
    const slope = (ma7 - ma25) / ma25;
    if (slope > 0.02) trend = "up";
    else if (slope < -0.02) trend = "down";
  }

  return {
    ma7,
    ma25,
    ma99,
    ema12,
    ema26,
    macd,
    rsi14,
    boll,
    stoch: stochKd(candles, 14, 3),
    atr14,
    atrPct,
    volumeSma20,
    volumeRatio,
    recentHigh,
    recentLow,
    distToHighPct: recentHigh && last ? ((last - recentHigh) / recentHigh) * 100 : null,
    distToLowPct: recentLow && last ? ((last - recentLow) / recentLow) * 100 : null,
    trend,
    maAlignment,
  };
}

export function computeCrypto(
  candles: Candle[],
  ctx: {
    liquidityUsd?: number | null;
    volume24h?: number | null;
    marketCap?: number | null;
    buys1h?: number | null;
    sells1h?: number | null;
    buys24h?: number | null;
    sells24h?: number | null;
    ageDays?: number | null;
    change1h?: number | null;
    change6h?: number | null;
    change24h?: number | null;
  }
): CryptoIndicators {
  const last = candles.length ? candles[candles.length - 1] : null;
  const wick = last ? lastWickStats(last) : null;
  const liq = ctx.liquidityUsd ?? null;
  const vol24 = ctx.volume24h ?? null;
  const turnover = vol24 != null && liq != null && liq > 0 ? vol24 / liq : null;
  const mcLiq =
    ctx.marketCap != null && liq != null && liq > 0 ? ctx.marketCap / liq : null;

  const buySellRatio1h =
    ctx.buys1h != null && ctx.sells1h != null && ctx.sells1h > 0
      ? ctx.buys1h / ctx.sells1h
      : null;
  const buySellRatio24h =
    ctx.buys24h != null && ctx.sells24h != null && ctx.sells24h > 0
      ? ctx.buys24h / ctx.sells24h
      : null;

  // Volume falling while price still pumping => divergence
  let volumePriceDiverged: boolean | null = null;
  if (candles.length >= 12) {
    const recent = candles.slice(-6);
    const earlier = candles.slice(-12, -6);
    const volRecent = recent.reduce((s, c) => s + c[5], 0) / recent.length;
    const volEarlier = earlier.reduce((s, c) => s + c[5], 0) / earlier.length;
    const pxRecent = recent[recent.length - 1][4];
    const pxEarlier = earlier[earlier.length - 1][4];
    volumePriceDiverged = pxRecent > pxEarlier * 1.05 && volRecent < volEarlier * 0.7;
  }

  const ageDays = ctx.ageDays ?? null;
  const thinPool = liq != null && liq < 30000;
  const newTokenHighRisk = ageDays != null && ageDays <= 7;
  const washSuspect = turnover != null && turnover >= 20;
  const momentumExhausted =
    ctx.change24h != null && ctx.change1h != null
      ? ctx.change24h > 40 && ctx.change1h < -5
      : null;

  return {
    liquidityUsd: liq,
    volume24h: vol24,
    turnover,
    mcLiqRatio: mcLiq,
    buySellRatio1h,
    buySellRatio24h,
    ageDays,
    wickBodyRatio: wick?.wickBodyRatio ?? null,
    upperWickPct: wick?.upperWickPct ?? null,
    lowerWickPct: wick?.lowerWickPct ?? null,
    pumpDump1h: ctx.change1h ?? null,
    pumpDump6h: ctx.change6h ?? null,
    pumpDump24h: ctx.change24h ?? null,
    volumePriceDiverged,
    thinPool,
    newTokenHighRisk,
    washSuspect,
    momentumExhausted,
  };
}

export function buildSignals(
  t: TraditionalIndicators,
  c: CryptoIndicators
): IndicatorSignal[] {
  const out: IndicatorSignal[] = [];
  const push = (s: IndicatorSignal) => out.push(s);

  push({
    key: "trend",
    label: "趋势方向",
    group: "traditional",
    status: t.trend === "up" ? "ok" : t.trend === "down" ? "warn" : "info",
    value: t.trend === "up" ? "上行" : t.trend === "down" ? "下行" : "震荡",
    detail: `MA 排列 ${t.maAlignment === "bull" ? "多头" : t.maAlignment === "bear" ? "空头" : t.maAlignment === "mixed" ? "纠缠" : "不足"}`,
  });

  if (t.ma7 != null && t.ma25 != null) {
    push({
      key: "ma",
      label: "均线系统",
      group: "traditional",
      status: t.maAlignment === "bull" ? "ok" : t.maAlignment === "bear" ? "warn" : "info",
      value: `MA7 ${fmt(t.ma7)} / MA25 ${fmt(t.ma25)}${t.ma99 != null ? ` / MA99 ${fmt(t.ma99)}` : ""}`,
      detail: "短中长均线位置关系，判断趋势结构",
    });
  }

  if (t.macd) {
    push({
      key: "macd",
      label: "MACD",
      group: "traditional",
      status: t.macd.signal === "golden" ? "ok" : t.macd.signal === "death" ? "danger" : t.macd.hist >= 0 ? "info" : "warn",
      value:
        t.macd.signal === "golden"
          ? "金叉"
          : t.macd.signal === "death"
            ? "死叉"
            : `柱 ${t.macd.hist >= 0 ? "+" : ""}${t.macd.hist.toFixed(6)}`,
      detail: `DIF ${t.macd.dif.toFixed(6)} / DEA ${t.macd.dea.toFixed(6)}`,
    });
  }

  if (t.rsi14 != null) {
    push({
      key: "rsi",
      label: "RSI(14)",
      group: "traditional",
      status: t.rsi14 >= 70 ? "danger" : t.rsi14 <= 30 ? "warn" : "ok",
      value: t.rsi14.toFixed(1),
      detail: t.rsi14 >= 70 ? "超买区，短线回调概率升高" : t.rsi14 <= 30 ? "超卖区，或有反弹但趋势未必转" : "中性动能区间",
    });
  }

  if (t.boll) {
    push({
      key: "boll",
      label: "布林带",
      group: "traditional",
      status: t.boll.pctB > 1 ? "danger" : t.boll.pctB < 0 ? "warn" : t.boll.bandwidth > 0.25 ? "warn" : "ok",
      value: `%B ${t.boll.pctB.toFixed(2)} / 带宽 ${(t.boll.bandwidth * 100).toFixed(1)}%`,
      detail: t.boll.pctB > 1 ? "价格突破上轨" : t.boll.pctB < 0 ? "价格跌破下轨" : "价格在轨道内",
    });
  }

  if (t.stoch) {
    push({
      key: "stoch",
      label: "随机指标 KD",
      group: "traditional",
      status: t.stoch.k >= 80 ? "danger" : t.stoch.k <= 20 ? "warn" : "info",
      value: `K ${t.stoch.k.toFixed(1)} / D ${t.stoch.d.toFixed(1)}`,
      detail: "衡量收盘价在近期高低区间的相对位置",
    });
  }

  if (t.atrPct != null) {
    push({
      key: "atr",
      label: "波动 ATR%",
      group: "traditional",
      status: t.atrPct > 15 ? "danger" : t.atrPct > 8 ? "warn" : "ok",
      value: `${t.atrPct.toFixed(2)}%`,
      detail: t.atrPct > 8 ? "波动偏高，止损需放宽或仓位降低" : "波动相对可控",
    });
  }

  if (t.volumeRatio != null) {
    push({
      key: "vol_ratio",
      label: "量比",
      group: "traditional",
      status: t.volumeRatio >= 2.5 ? "warn" : t.volumeRatio < 0.5 ? "info" : "ok",
      value: `${t.volumeRatio.toFixed(2)}x`,
      detail: t.volumeRatio >= 2.5 ? "放量明显，需辨认是突破还是出货" : t.volumeRatio < 0.5 ? "缩量，趋势动能不足" : "量能正常",
    });
  }

  if (t.distToHighPct != null && t.recentHigh != null) {
    push({
      key: "range",
      label: "近端高低点",
      group: "traditional",
      status: t.distToHighPct > -3 ? "warn" : "info",
      value: `距高 ${t.distToHighPct.toFixed(1)}% / 距低 ${(t.distToLowPct ?? 0).toFixed(1)}%`,
      detail: "相对近 48 根K线高低点的位置",
    });
  }

  // --- crypto ---
  if (c.turnover != null) {
    push({
      key: "turnover",
      label: "换手/周转",
      group: "crypto",
      status: c.washSuspect ? "danger" : c.turnover < 0.05 ? "warn" : "ok",
      value: `${c.turnover.toFixed(2)}x`,
      detail: c.washSuspect ? "量/池比异常高，疑似刷量" : c.turnover < 0.05 ? "相对池子成交过冷" : "量池关系尚可",
    });
  }

  if (c.mcLiqRatio != null) {
    push({
      key: "mc_liq",
      label: "市值/流动性",
      group: "crypto",
      status: c.mcLiqRatio > 50 ? "danger" : c.mcLiqRatio > 20 ? "warn" : "ok",
      value: `${c.mcLiqRatio.toFixed(1)}x`,
      detail: c.mcLiqRatio > 50 ? "价格相对池子虚高，砸盘空间大" : "市值与池子支撑相对合理",
    });
  }

  if (c.buySellRatio1h != null || c.buySellRatio24h != null) {
    const r = c.buySellRatio1h ?? c.buySellRatio24h!;
    push({
      key: "bs_ratio",
      label: "买卖笔数比",
      group: "crypto",
      status: r >= 3 ? "warn" : r < 0.7 ? "danger" : "ok",
      value: `1h ${c.buySellRatio1h != null ? c.buySellRatio1h.toFixed(2) : "-"} / 24h ${c.buySellRatio24h != null ? c.buySellRatio24h.toFixed(2) : "-"}`,
      detail: r >= 3 ? "买盘极端占优，警惕拉盘" : r < 0.7 ? "卖压占优" : "买卖相对平衡",
    });
  }

  if (c.wickBodyRatio != null) {
    push({
      key: "wick",
      label: "影线/实体",
      group: "crypto",
      status: c.wickBodyRatio > 3 ? "warn" : "ok",
      value: `${c.wickBodyRatio.toFixed(1)}x（上影 ${((c.upperWickPct ?? 0) * 100).toFixed(0)}% / 下影 ${((c.lowerWickPct ?? 0) * 100).toFixed(0)}%）`,
      detail: c.wickBodyRatio > 3 ? "长影线，短线多空争夺激烈或插针" : "K线形态相对正常",
    });
  }

  if (c.pumpDump24h != null) {
    push({
      key: "pump",
      label: "多窗涨跌",
      group: "crypto",
      status:
        Math.abs(c.pumpDump24h) > 80 || (c.momentumExhausted ? true : false)
          ? "danger"
          : Math.abs(c.pumpDump24h) > 40
            ? "warn"
            : "ok",
      value: `1h ${fmtPct(c.pumpDump1h)} / 6h ${fmtPct(c.pumpDump6h)} / 24h ${fmtPct(c.pumpDump24h)}`,
      detail: c.momentumExhausted ? "24h 大涨后 1h 回落，动能衰减" : "短中期价格波动",
    });
  }

  if (c.volumePriceDiverged != null) {
    push({
      key: "div",
      label: "量价背离",
      group: "crypto",
      status: c.volumePriceDiverged ? "danger" : "ok",
      value: c.volumePriceDiverged ? "疑似背离" : "未检测到",
      detail: c.volumePriceDiverged ? "价升量缩，冲高回落风险上升" : "近端量价未现明显背离",
    });
  }

  push({
    key: "pool",
    label: "池子厚度",
    group: "crypto",
    status: c.thinPool ? "danger" : "ok",
    value: c.liquidityUsd != null ? `$${Math.round(c.liquidityUsd).toLocaleString()}` : "未知",
    detail: c.thinPool ? "浅池，大额买卖易剧烈滑点" : "流动性相对可交易",
  });

  push({
    key: "age",
    label: "币龄风险",
    group: "crypto",
    status: c.newTokenHighRisk ? "warn" : "info",
    value: c.ageDays != null ? `${c.ageDays} 天` : "未知",
    detail: c.newTokenHighRisk ? "上线≤7天，波动与操纵风险更高" : "已过最早期窗口",
  });

  return out;
}

function fmt(n: number) {
  if (n >= 1) return n.toPrecision(4);
  return n.toExponential(2);
}
function fmtPct(n: number | null | undefined) {
  if (n == null) return "-";
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

export function summarizeStage(t: TraditionalIndicators, c: CryptoIndicators): string {
  if (c.momentumExhausted) return "冲高滞涨";
  if (t.trend === "up" && t.maAlignment === "bull") return "趋势上行";
  if (t.trend === "down" && t.maAlignment === "bear") return "趋势下行";
  if (t.rsi14 != null && t.rsi14 >= 70) return "超买拥挤";
  if (t.rsi14 != null && t.rsi14 <= 30) return "超卖低位";
  return "震荡整理";
}
