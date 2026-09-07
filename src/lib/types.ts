export type Verdict = "red" | "yellow" | "green";

export interface DimensionScore {
  name: string;
  score: number; // 0-100
  verdict: Verdict;
  details: string[];
}

export interface VetoResult {
  vetoed: boolean;
  reasons: string[];
}

export interface TokenReport {
  address: string;
  chain: string;
  symbol: string;
  name: string;
  timestamp: number;
  veto: VetoResult;
  overallVerdict: Verdict;
  overallScore: number;
  dimensions: {
    contractSecurity: DimensionScore;
    tokenDistribution: DimensionScore;
    liquidityHealth: DimensionScore;
    smartMoney: DimensionScore;
    narrative: DimensionScore;
  };
  crossValidation?: {
    dexScreenerPrice: number;
    coinGeckoPrice: number;
    priceDiffPct: number;
    consistent: boolean;
    volumeDiffPct: number | null;
  };
  stockToken?: {
    isStockToken: boolean;
    issuer: string | null;
    isVerifiedIssuer: boolean;
    underlyingTicker: string | null;
    underlyingName: string | null;
    tokenType: "single" | "etf" | "leveraged" | null;
    warnings: string[];
    anchor?: { onChainPrice: number; realStockPrice: number | null; deviationPct: number | null; status: string };
    isSuspectedFake?: boolean;
    fakeReason?: string | null;
    tradingVenue?: "dex" | "cex" | "unknown";
    cexInfo?: { exchange: string; pair: string; price: number; volume24hUsd: number | null };
  };
  rawData: {
    goplus?: Record<string, unknown>;
    dexscreener?: Record<string, unknown>;
    coingecko?: { marketCapUsd?: number; fdvUsd?: number; volumeH24Usd?: number };
    cmc?: { exchanges?: string[]; cmcRank?: number | null; numMarketPairs?: number; tags?: string[]; circulatingSupply?: number; totalSupply?: number; maxSupply?: number | null };
  };
}

export interface GoPlusTokenSecurity {
  is_honeypot?: string;
  is_open_source?: string;
  is_proxy?: string;
  is_mintable?: string;
  owner_change_balance?: string;
  can_take_back_ownership?: string;
  selfdestruct?: string;
  buy_tax?: string;
  sell_tax?: string;
  holder_count?: string;
  lp_holder_count?: string;
  is_anti_whale?: string;
  is_blacklisted?: string;
  holders?: Array<{ address: string; percent: string; is_locked?: number }>;
  lp_holders?: Array<{ address: string; percent: string; is_locked?: number }>;
  creator_address?: string;
  creator_percent?: string;
  owner_address?: string;
  owner_percent?: string;
  top_10_holder_rate?: string;
}

export interface DexScreenerPair {
  chainId: string;
  dexId: string;
  pairAddress: string;
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; name: string; symbol: string };
  priceUsd: string;
  txns: { m5: { buys: number; sells: number }; h1: { buys: number; sells: number }; h6: { buys: number; sells: number }; h24: { buys: number; sells: number } };
  volume: { h24: number; h6: number; h1: number; m5: number };
  liquidity: { usd: number; base: number; quote: number };
  fdv: number;
  marketCap: number;
  pairCreatedAt: number;
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  labels?: string[];
  info?: { socials?: Array<{ type: string; url: string }>; websites?: Array<{ url: string }> };
}

export interface CacheEntry {
  report: TokenReport;
  expiry: number;
}
