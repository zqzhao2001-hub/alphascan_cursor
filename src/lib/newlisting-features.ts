/**
 * New-listing (打新) feature snapshot for offline training / future models.
 * Persisted on track_records.features when category = newlisting.
 */

export interface NewListingFeatures {
  schemaVersion: 2;
  category: "newlisting";
  ageTier: "d1" | "d3" | "d7";
  source: string | null;
  discoverScore: number | null;
  dataSource: "gmgn" | "blockscout" | "none";
  // Market
  price: number | null;
  liquidity: number | null;
  volume24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  turnover: number | null;
  buySellRatio: number | null;
  // Security (nullable when source lacks the field)
  isHoneypot: boolean | null;
  buyTax: number | null;
  sellTax: number | null;
  renouncedMint: boolean | null;
  renouncedFreeze: boolean | null;
  top10HolderRate: number | null;
  devHoldingRate: number | null;
  ratTraderRate: number | null;
  bundlerRate: number | null;
  sniperCount: number | null;
  rugRatio: number | null;
  smartDegenCount: number | null;
  isWashTrading: boolean | null;
  hasTwitter: boolean | null;
  hasTelegram: boolean | null;
  hasWebsite: boolean | null;
  // Scores
  riskScore: number;
  riskVerdict: "safe" | "caution" | "high_risk";
  dangerCount: number;
  warnCount: number;
  unknownCount: number;
  /** Per-check status map for flexible training. */
  checkStatus: Record<string, "ok" | "warn" | "danger" | "unknown">;
}

export function buildNewListingFeatures(input: {
  ageTier: "d1" | "d3" | "d7";
  source?: string | null;
  discoverScore?: number | null;
  dataSource: "gmgn" | "blockscout" | "none";
  price: number | null;
  liquidity: number | null;
  volume24h?: number | null;
  buys24h?: number | null;
  sells24h?: number | null;
  sec?: {
    isHoneypot: boolean | null;
    buyTax: number | null;
    sellTax: number | null;
    renouncedMint: boolean | null;
    renouncedFreeze: boolean | null;
    top10HolderRate: number | null;
    devHoldingRate: number | null;
    ratTraderRate: number | null;
    bundlerRate: number | null;
    sniperCount: number | null;
    rugRatio: number | null;
    smartDegenCount: number | null;
    isWashTrading: boolean | null;
    socials?: { twitter: string | null; telegram: string | null; website: string | null };
  } | null;
  riskScore: number;
  riskVerdict: "safe" | "caution" | "high_risk";
  dangerCount: number;
  warnCount: number;
  unknownCount: number;
  checks: Array<{ key: string; status: "ok" | "warn" | "danger" | "unknown" }>;
}): NewListingFeatures {
  const liq = input.liquidity ?? null;
  const vol = input.volume24h ?? null;
  const buys = input.buys24h ?? null;
  const sells = input.sells24h ?? null;
  const sec = input.sec;
  const checkStatus: NewListingFeatures["checkStatus"] = {};
  for (const c of input.checks) checkStatus[c.key] = c.status;

  return {
    schemaVersion: 2,
    category: "newlisting",
    ageTier: input.ageTier,
    source: input.source ?? null,
    discoverScore: input.discoverScore ?? null,
    dataSource: input.dataSource,
    price: input.price,
    liquidity: liq,
    volume24h: vol,
    buys24h: buys,
    sells24h: sells,
    turnover: vol != null && liq != null && liq > 0 ? vol / liq : null,
    buySellRatio: buys != null && sells != null && sells > 0 ? buys / sells : null,
    isHoneypot: sec?.isHoneypot ?? null,
    buyTax: sec?.buyTax ?? null,
    sellTax: sec?.sellTax ?? null,
    renouncedMint: sec?.renouncedMint ?? null,
    renouncedFreeze: sec?.renouncedFreeze ?? null,
    top10HolderRate: sec?.top10HolderRate ?? null,
    devHoldingRate: sec?.devHoldingRate ?? null,
    ratTraderRate: sec?.ratTraderRate ?? null,
    bundlerRate: sec?.bundlerRate ?? null,
    sniperCount: sec?.sniperCount ?? null,
    rugRatio: sec?.rugRatio ?? null,
    smartDegenCount: sec?.smartDegenCount ?? null,
    isWashTrading: sec?.isWashTrading ?? null,
    hasTwitter: sec ? !!sec.socials?.twitter?.trim() : null,
    hasTelegram: sec ? !!sec.socials?.telegram?.trim() : null,
    hasWebsite: sec ? !!sec.socials?.website?.trim() : null,
    riskScore: input.riskScore,
    riskVerdict: input.riskVerdict,
    dangerCount: input.dangerCount,
    warnCount: input.warnCount,
    unknownCount: input.unknownCount,
    checkStatus,
  };
}
