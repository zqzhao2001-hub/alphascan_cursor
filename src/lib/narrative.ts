import type { DexScreenerPair } from "./types";

export type NarrativeStage = "sprouting" | "fermenting" | "fomo" | "declining" | "dead";

export interface NarrativeAnalysis {
  meta: string;
  metaHeat: "cold" | "warm" | "hot" | "overheated";
  acceleration: number;
  accelerationLabel: string;
  stage: NarrativeStage;
  stageLabel: string;
  stageReason: string;
  boostAmount: number;
  confidence: "low" | "medium" | "high";
}

const META_KEYWORDS: Record<string, string[]> = {
  "预言机/数据": ["oracle", "chainlink", "pyth", "band", "api3", "tellor", "dia"],
  "AI Agent": ["ai", "gpt", "agent", "neural", "llm", "openai", "claude", "copilot", "brain", "intelligence", "ml", "model", "sentient", "cortex"],
  "动物系 Meme": ["dog", "inu", "shib", "doge", "cat", "pepe", "frog", "bear", "bull", "ape", "monkey", "panda", "whale", "wolf", "hamster", "penguin", "bonk", "floki", "babydoge", "samo"],
  "政治系": ["trump", "maga", "biden", "election", "vote", "president", "political", "patriot"],
  "名人系": ["elon", "musk", "celebrity", "drake", "kanye", "ye", "snoop", "tate"],
  "GameFi": ["game", "play", "quest", "battle", "arena", "guild", "nft", "metaverse", "virtual", "pixel", "axie"],
  "DeFi/DEX": ["swap", "lend", "yield", "farm", "stake", "vault", "liquidity", "defi", "dex", "amm", "perp", "aerodrome", "uniswap", "sushi", "curve", "velodrome", "pancake", "raydium", "orca", "jupiter", "aave", "compound", "morpho", "pendle", "gmx", "camelot", "trader", "exchange", "borrow", "lending", "staking"],
  "RWA/股票代币化": ["rwa", "real", "estate", "gold", "treasury", "bond", "tokenize", "ondo", "maple", "bstocks", "xstock", "backed", "tradr", "graniteshares", "direxion", "tokenized stock", "stock token"],
  "RWA": [],
  "DePIN": ["depin", "iot", "sensor", "compute", "gpu", "render", "wireless", "helium", "hivemapper", "io.net", "akash"],
  "SocialFi": ["social", "friend", "chat", "message", "community", "farcaster", "lens", "follow"],
  "L2/基础设施": ["layer", "bridge", "rollup", "protocol", "infra", "modular", "consensus", "validator", "sequencer", "optimism", "arbitrum", "zksync", "starknet", "scroll", "mantle", "blast"],
  "隐私/ZK": ["privacy", "zero", "anonymous", "mixer", "stealth", "encrypt", "confidential", "arcium", "aztec", "mpc", "fhe", "homomorphic", "secret", "zkp", "zk"],
  "存储": ["storage", "file", "ipfs", "arweave", "filecoin"],
  "Restaking": ["restake", "restaking", "eigen", "lrt", "symbiotic", "ether.fi", "puffer", "renzo"],
  "稳定币": ["usd", "stable", "peg", "dollar", "usdc", "usdt", "dai", "frax", "lusd"],
  "炒作/梗币": ["moon", "rocket", "100x", "gem", "alpha", "based", "wojak", "chad", "sigma", "cope", "hopium"],
  "跨链": ["cross", "wormhole", "layerzero", "stargate", "multichain", "axelar", "celer", "hop"],
};

export function identifyMeta(symbol: string, name: string, labels?: string[], website?: string): string {
  const text = ` ${symbol} ${name} ${(labels || []).join(" ")} ${website || ""} `.toLowerCase();
  for (const [meta, keywords] of Object.entries(META_KEYWORDS)) {
    if (keywords.some((kw) => {
      if (kw.length <= 2) return text.includes(` ${kw} `) || text.startsWith(`${kw} `) || text.endsWith(` ${kw}`);
      return text.includes(kw);
    })) return meta;
  }
  return "未分类";
}

export function calcAcceleration(pair: DexScreenerPair | null): { value: number; label: string } {
  if (!pair?.txns) return { value: 1, label: "无数据" };

  const m5Buys = pair.txns.m5?.buys || 0;
  const h24Buys = pair.txns.h24?.buys || 1;

  const acceleration = h24Buys > 0 ? (m5Buys * 288) / h24Buys : 1;

  let label = "正常";
  if (acceleration > 5) label = "极度加速，短期资金涌入";
  else if (acceleration > 3) label = "明显加速，热度正在攀升";
  else if (acceleration > 1.5) label = "轻度加速";
  else if (acceleration < 0.3) label = "热度退潮，买入大幅放缓";
  else if (acceleration < 0.5) label = "热度下降";

  return { value: Math.round(acceleration * 100) / 100, label };
}

export function determineStage(
  pair: DexScreenerPair | null,
  acceleration: number
): { stage: NarrativeStage; label: string; reason: string } {
  if (!pair) return { stage: "dead", label: "数据不足", reason: "无交易对数据" };

  const ageMs = Date.now() - (pair.pairCreatedAt || Date.now());
  const ageHours = ageMs / (1000 * 60 * 60);
  const priceChange24h = pair.priceChange?.h24 || 0;
  const priceChange1h = pair.priceChange?.h1 || 0;
  const buys24 = pair.txns?.h24?.buys || 0;
  const sells24 = pair.txns?.h24?.sells || 0;
  const buyRatio = buys24 > 0 ? buys24 / (buys24 + sells24) : 0.5;

  // Dead: very old + no volume
  if (ageHours > 168 && (pair.volume?.h24 || 0) < 1000) {
    return { stage: "dead", label: "长尾/死亡", reason: "上线超 7 天且 24h 成交不足 $1000" };
  }

  // Declining: price dropping + acceleration low
  if (priceChange24h < -30 && acceleration < 0.8) {
    return { stage: "declining", label: "衰退期", reason: `24h 跌 ${priceChange24h}%，买入加速度仅 ${acceleration}x` };
  }

  // FOMO peak: big gains but 1h slowing
  if (priceChange24h > 100 && priceChange1h < 0 && buyRatio < 0.45) {
    return { stage: "fomo", label: "主升末期", reason: `24h 涨 ${priceChange24h}% 但近 1h 转跌，买入占比 ${(buyRatio * 100).toFixed(0)}%` };
  }

  // FOMO rising: big gains + still accelerating
  if (priceChange24h > 50 && acceleration > 2) {
    return { stage: "fomo", label: "主升浪中", reason: `24h 涨 ${priceChange24h}%，加速度 ${acceleration}x，FOMO 阶段` };
  }

  // Fermenting: moderate activity, early
  if (ageHours < 48 && acceleration > 1.2 && priceChange24h > 0) {
    return { stage: "fermenting", label: "发酵期", reason: `上线 ${ageHours.toFixed(0)}h，热度加速中` };
  }

  // Sprouting: very new
  if (ageHours < 6) {
    return { stage: "sprouting", label: "萌芽期", reason: `上线仅 ${ageHours.toFixed(1)} 小时，极早期` };
  }

  // Default
  if (acceleration > 1) {
    return { stage: "fermenting", label: "发酵期", reason: "热度高于基准" };
  }
  return { stage: "declining", label: "平稳/降温", reason: "无明显催化信号" };
}

export async function fetchBoostInfo(address: string, chain: string): Promise<number> {
  try {
    const url = `https://api.dexscreener.com/orders/v1/${chain}/${address}`;
    const res = await fetch(url, { next: { revalidate: 60 } });
    if (!res.ok) return 0;
    const orders = await res.json();
    if (!Array.isArray(orders)) return 0;
    const totalPaid = orders.reduce((sum: number, o: { paymentAmount?: number }) =>
      sum + (o.paymentAmount || 0), 0);
    return totalPaid;
  } catch {
    return 0;
  }
}

export async function analyzeNarrative(
  pair: DexScreenerPair | null,
  address: string,
  chain: string
): Promise<NarrativeAnalysis> {
  const symbol = pair?.baseToken?.symbol || "";
  const name = pair?.baseToken?.name || "";
  const labels = pair?.labels as string[] | undefined;
  const website = pair?.info?.websites?.[0]?.url;

  const meta = identifyMeta(symbol, name, labels, website);
  const { value: acceleration, label: accelerationLabel } = calcAcceleration(pair);
  const { stage, label: stageLabel, reason: stageReason } = determineStage(pair, acceleration);
  const boostAmount = await fetchBoostInfo(address, chain);

  // Meta heat (simplified - full version would search DEXScreener for same-meta tokens)
  let metaHeat: "cold" | "warm" | "hot" | "overheated" = "warm";
  if (meta === "未分类") metaHeat = "cold";
  else if (acceleration > 3) metaHeat = "hot";
  else if (acceleration > 5) metaHeat = "overheated";

  // Confidence based on data availability
  let confidence: "low" | "medium" | "high" = "medium";
  if (!pair) confidence = "low";
  else if (pair.txns?.h24?.buys && pair.txns.h24.buys > 100) confidence = "high";

  return {
    meta,
    metaHeat,
    acceleration,
    accelerationLabel,
    stage,
    stageLabel,
    stageReason,
    boostAmount,
    confidence,
  };
}
