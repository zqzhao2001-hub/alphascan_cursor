import type { DexScreenerPair } from "./types";
import {
  type Candle,
  type IndicatorSignal,
  type TraditionalIndicators,
  type CryptoIndicators,
  computeTraditional,
  computeCrypto,
  buildSignals,
  summarizeStage,
} from "./kline-indicators";
import { buildEmbedUrl, resolveGtNetwork } from "./kline-networks";

export { buildEmbedUrl, resolveGtNetwork } from "./kline-networks";

const GT_API = "https://api.geckoterminal.com/api/v2";

export interface KlineAnalysis {
  network: string;
  poolAddress: string;
  embedUrl: string;
  timeframe: string;
  candleCount: number;
  lastPrice: number | null;
  stage: string;
  traditional: TraditionalIndicators;
  crypto: CryptoIndicators;
  signals: IndicatorSignal[];
  riskScore: number; // 0-100 higher = healthier tape
  summary: string;
  bullets: string[];
}

async function fetchOhlcv(network: string, pool: string): Promise<Candle[]> {
  // Prefer 15m for short-horizon crypto; fallback to 1h
  const attempts: Array<{ path: string; label: string }> = [
    { path: `ohlcv/minute?aggregate=15&limit=120&currency=usd`, label: "15m" },
    { path: `ohlcv/hour?aggregate=1&limit=120&currency=usd`, label: "1h" },
  ];
  for (const a of attempts) {
    try {
      const url = `${GT_API}/networks/${network}/pools/${encodeURIComponent(pool)}/${a.path}`;
      const res = await fetch(url, {
        headers: { accept: "application/json" },
      });
      if (!res.ok) continue;
      const json = await res.json();
      const list: number[][] = json?.data?.attributes?.ohlcv_list || [];
      if (!Array.isArray(list) || list.length < 20) continue;
      // GT returns newest-first sometimes; normalize ascending
      const candles: Candle[] = list
        .map((r) => [r[0], r[1], r[2], r[3], r[4], r[5]] as Candle)
        .filter((r) => r.every((x) => typeof x === "number" && Number.isFinite(x)));
      candles.sort((x, y) => x[0] - y[0]);
      if (candles.length >= 20) return candles;
    } catch {
      /* try next */
    }
  }
  return [];
}

function scoreFromSignals(signals: IndicatorSignal[]): number {
  let score = 72;
  for (const s of signals) {
    if (s.status === "danger") score -= 12;
    else if (s.status === "warn") score -= 5;
    else if (s.status === "ok") score += 1;
  }
  return Math.max(0, Math.min(100, score));
}

function bulletsFrom(signals: IndicatorSignal[], stage: string): string[] {
  const danger = signals.filter((s) => s.status === "danger");
  const warn = signals.filter((s) => s.status === "warn");
  const ok = signals.filter((s) => s.status === "ok");
  const out: string[] = [`当前阶段：${stage}`];
  for (const s of [...danger, ...warn].slice(0, 4)) {
    out.push(`${s.label}：${s.value} — ${s.detail}`);
  }
  if (out.length < 3) {
    for (const s of ok.slice(0, 2)) out.push(`${s.label}：${s.value}`);
  }
  return out.slice(0, 6);
}

export async function analyzeKline(input: {
  chain: string;
  pair: DexScreenerPair | null;
  marketCap?: number | null;
}): Promise<KlineAnalysis | null> {
  const pair = input.pair;
  if (!pair?.pairAddress) return null;
  const network = resolveGtNetwork(input.chain, pair.chainId);
  if (!network) return null;

  const candles = await fetchOhlcv(network, pair.pairAddress);
  if (candles.length < 20) return null;

  const ageDays = pair.pairCreatedAt
    ? Math.floor((Date.now() - pair.pairCreatedAt) / 86400000)
    : null;

  const traditional = computeTraditional(candles);
  const crypto = computeCrypto(candles, {
    liquidityUsd: pair.liquidity?.usd ?? null,
    volume24h: pair.volume?.h24 ?? null,
    marketCap: input.marketCap ?? pair.marketCap ?? pair.fdv ?? null,
    buys1h: pair.txns?.h1?.buys ?? null,
    sells1h: pair.txns?.h1?.sells ?? null,
    buys24h: pair.txns?.h24?.buys ?? null,
    sells24h: pair.txns?.h24?.sells ?? null,
    ageDays,
    change1h: pair.priceChange?.h1 ?? null,
    change6h: pair.priceChange?.h6 ?? null,
    change24h: pair.priceChange?.h24 ?? null,
  });
  const signals = buildSignals(traditional, crypto);
  const stage = summarizeStage(traditional, crypto);
  const riskScore = scoreFromSignals(signals);
  const bullets = bulletsFrom(signals, stage);
  const lastPrice = candles[candles.length - 1][4];

  return {
    network,
    poolAddress: pair.pairAddress,
    embedUrl: buildEmbedUrl(network, pair.pairAddress),
    timeframe: "15m/1h",
    candleCount: candles.length,
    lastPrice,
    stage,
    traditional,
    crypto,
    signals,
    riskScore,
    summary: `${stage}；盘面健康度 ${riskScore}/100。共 ${signals.length} 项指标，危险 ${signals.filter((s) => s.status === "danger").length} / 警告 ${signals.filter((s) => s.status === "warn").length}。`,
    bullets,
  };
}

/** LLM-facing plain text from structured kline analysis */
export function formatKlineForPrompt(k: KlineAnalysis): string {
  const lines = [
    `K线阶段: ${k.stage}`,
    `盘面分: ${k.riskScore}/100`,
    `周期: ${k.timeframe} (${k.candleCount} 根)`,
    ...k.signals.map((s) => `[${s.group}/${s.status}] ${s.label}: ${s.value} | ${s.detail}`),
  ];
  return lines.join("\n");
}
