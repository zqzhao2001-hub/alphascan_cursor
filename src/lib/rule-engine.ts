import type { GoPlusTokenSecurity, DexScreenerPair, DimensionScore, VetoResult, Verdict, TokenReport } from "./types";
import type { NarrativeAnalysis } from "./narrative";
import { analyzeNarrative } from "./narrative";
import type { BirdeyeTopTradersResult } from "./birdeye";
import type { RugCheckSummary } from "./rugcheck";
import type { SolscanEnrichedData } from "./solscan";
import type { HeliusEnrichedData } from "./helius";
import type { CmcTokenData } from "./cmc";

export type MintStatus = "fixed" | "capped_inflation" | "uncapped_inflation" | "unknown";

export interface MintAnalysis {
  status: MintStatus;
  label: string;
  detail: string;
  riskLevel: "low" | "medium" | "high";
}

export function analyzeMintStatus(
  goplus: GoPlusTokenSecurity | null | undefined,
  cmc: CmcTokenData | null | undefined,
): MintAnalysis {
  const isMintable = goplus?.is_mintable === "1";
  const maxSupply = cmc?.maxSupply ?? null;
  const totalSupply = cmc?.totalSupply ?? 0;
  const circulating = cmc?.circulatingSupply ?? 0;
  const ownerAddr = goplus?.owner_address || null;
  const holderCount = parseInt(goplus?.holder_count || "0");

  if (!isMintable) {
    return {
      status: "fixed",
      label: "固定供应",
      detail: "合约无 mint 函数，代币总量不可增加",
      riskLevel: "low",
    };
  }

  // Mintable = true beyond this point
  if (maxSupply && maxSupply > 0) {
    const released = totalSupply > 0 ? (circulating / totalSupply * 100).toFixed(1) : "?";
    const remaining = totalSupply > 0 ? ((maxSupply - totalSupply) / maxSupply * 100).toFixed(1) : "?";
    return {
      status: "capped_inflation",
      label: "有上限增发",
      detail: `最大供应量 ${fmtNum(maxSupply)}，当前流通 ${released}%，剩余可增发 ${remaining}%`,
      riskLevel: "low",
    };
  }

  // No max supply, but is mintable
  // Distinguish by project maturity signals
  const isEstablished = holderCount > 5000 || (cmc?.cmcRank && cmc.cmcRank < 500);
  if (isEstablished || !ownerAddr) {
    return {
      status: "uncapped_inflation",
      label: "无上限增发（程序化排放）",
      detail: ownerAddr
        ? `合约可增发且无最大供应量，但持有人 ${holderCount} / CMC 排名 ${cmc?.cmcRank ?? "N/A"}，大概率为协议 schedule 排放`
        : "合约可增发但 owner 已 renounce，增发由合约逻辑控制",
      riskLevel: "medium",
    };
  }

  return {
    status: "uncapped_inflation",
    label: "⚠ 无上限增发（高风险）",
    detail: `合约可增发，无最大供应量，owner 为 ${ownerAddr?.slice(0, 10)}...，持有人仅 ${holderCount}`,
    riskLevel: "high",
  };
}

function fmtNum(n: number): string {
  if (n >= 1e12) return (n / 1e12).toFixed(2) + "T";
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return n.toFixed(0);
}

const WEIGHTS = {
  contractSecurity: 0.3,
  tokenDistribution: 0.25,
  liquidityHealth: 0.2,
  smartMoney: 0.15,
  narrative: 0.1,
};

function toVerdict(score: number): Verdict {
  if (score >= 70) return "green";
  if (score >= 40) return "yellow";
  return "red";
}

export function checkVeto(goplus: GoPlusTokenSecurity, cmc?: CmcTokenData | null): VetoResult {
  const reasons: string[] = [];

  // GoPlus returned empty - cannot veto without data
  if (!goplus || Object.keys(goplus).length === 0) {
    return { vetoed: false, reasons: [] };
  }

  if (goplus.is_honeypot === "1") reasons.push("蜜罐合约：买入后无法卖出");
  // is_mintable 不再一票否决：大型项目（如 ve(3,3) DEX）有程序化排放机制
  // 仅在 holder 极少且可增发时才 veto（高概率 rug）
  if (goplus.is_mintable === "1") {
    const holders = parseInt(goplus.holder_count || "0");
    if (holders > 0 && holders < 500) {
      reasons.push("可增发代币且持有人极少，Rug 风险高");
    }
  }

  const sellTax = parseFloat(goplus.sell_tax || "0");
  if (sellTax > 0.1) reasons.push(`卖出税 ${(sellTax * 100).toFixed(1)}% 超过 10%`);

  const lpLocked = goplus.lp_holders?.some((lp) => lp.is_locked === 1);
  const lpBurned = goplus.lp_holders?.some((lp) =>
    lp.address?.toLowerCase().includes("0x000000000000000000000000000000000000dead")
  );
  if (!lpLocked && !lpBurned && goplus.lp_holder_count) {
    // Don't veto established projects (high holder count or CMC top-500)
    const holders = parseInt(goplus.holder_count || "0");
    const isEstablished = holders >= 5000 || (cmc?.cmcRank && cmc.cmcRank < 500);
    if (!isEstablished) {
      reasons.push("流动性未锁定且未销毁：项目方可随时撤池");
    }
  }

  return { vetoed: reasons.length > 0, reasons };
}

export function scoreContractSecurityFromRugCheck(rc: RugCheckSummary, helius: HeliusEnrichedData | null = null): DimensionScore {
  const details: string[] = [];
  let score = rc.score_normalised;

  for (const risk of rc.risks) {
    if (risk.level === "danger") {
      details.push(`⛔ ${risk.name}${risk.value ? `：${risk.value}` : ""}`);
    } else if (risk.level === "warn") {
      details.push(`⚠ ${risk.name}${risk.value ? `：${risk.value}` : ""}`);
    }
  }

  if (rc.lpLockedPct > 0) {
    details.push(`LP 锁定 ${rc.lpLockedPct.toFixed(1)}%`);
    if (rc.lpLockedPct > 80) score = Math.min(100, score + 10);
  } else {
    details.push("LP 未锁定");
    score = Math.max(0, score - 15);
  }

  // Helius: mint/freeze authority check
  if (helius) {
    if (helius.mintAuthority) {
      score -= 15;
      details.push("⚠ Mint Authority 未撤销（可无限增发）");
    } else {
      details.push("✓ Mint Authority 已撤销");
    }
    if (helius.freezeAuthority) {
      score -= 10;
      details.push("⚠ Freeze Authority 存在（可冻结任何持有者）");
    }
    if (helius.creatorHistory && helius.creatorHistory.totalTokensCreated > 5) {
      score -= 10;
      details.push(`⚠ Dev 地址曾创建 ${helius.creatorHistory.totalTokensCreated} 个代币（批量发币）`);
    }
  }

  if (details.length === 0) details.push("RugCheck 未发现高危风险");
  score = Math.max(0, Math.min(100, score));

  return { name: "合约安全", score, verdict: toVerdict(score), details };
}

export function scoreTokenDistributionFromRugCheck(rc: RugCheckSummary, pair: DexScreenerPair | null, solscan: SolscanEnrichedData | null): DimensionScore {
  const details: string[] = [];
  let score = 70;

  // RugCheck concentration data
  const singleHolder = rc.risks.find((r) => r.name.includes("Single holder"));
  const highConc = rc.risks.find((r) => r.name.includes("concentration"));
  let rcTop10Pct: number | null = null;

  if (singleHolder) {
    const pct = parseFloat(singleHolder.value) || 0;
    if (pct > 50) { score -= 40; details.push(`[RugCheck] 单一地址持仓 ${singleHolder.value}，高度集中`); }
    else if (pct > 20) { score -= 20; details.push(`[RugCheck] 单一地址持仓 ${singleHolder.value}`); }
  }

  if (highConc) {
    rcTop10Pct = parseFloat(highConc.value) || null;
    details.push(`[RugCheck] Top 持仓集中度: ${highConc.value}`);
  }

  // Solscan enriched holder data
  if (solscan && solscan.holderCount > 0) {
    details.push(`[Solscan] 持有人数: ${solscan.holderCount.toLocaleString()}`);
    if (solscan.holderCount < 50) { score -= 20; details.push("持有人极少（<50），流动性风险高"); }
    else if (solscan.holderCount < 200) { score -= 10; details.push("持有人较少（<200）"); }

    if (solscan.top10Pct > 0) {
      details.push(`[Solscan] Top10 持仓: ${solscan.top10Pct.toFixed(1)}%`);
    }

    // Cross-validate: compare RugCheck vs Solscan top concentration
    if (rcTop10Pct !== null && solscan.top10Pct > 0) {
      const diff = Math.abs(rcTop10Pct - solscan.top10Pct);
      if (diff <= 5) {
        details.push(`✓ 双源数据一致（差异 ${diff.toFixed(1)}%）`);
      } else {
        details.push(`⚠ 双源数据偏差 ${diff.toFixed(1)}%，以 Solscan 链上数据为准`);
      }
    }

    // Score based on Solscan top10 (more accurate on-chain data)
    if (solscan.top10Pct > 80) { score -= 15; details.push("Top10 持仓极度集中（>80%）"); }
    else if (solscan.top10Pct > 50) { score -= 10; details.push("Top10 持仓较集中（>50%）"); }
  } else if (highConc) {
    // Fallback: only RugCheck available
    score -= 15;
    details.push("Top10 持仓超过 50%（仅 RugCheck 数据）");
  }

  if (pair?.txns?.h24) {
    const total = pair.txns.h24.buys + pair.txns.h24.sells;
    if (total > 5000) details.push(`24h 交易 ${total.toLocaleString()} 笔，活跃度高`);
    else if (total > 500) details.push(`24h 交易 ${total.toLocaleString()} 笔`);
  }

  if (pair?.marketCap && pair.marketCap > 1_000_000) {
    details.push(`市值 $${(pair.marketCap / 1_000_000).toFixed(0)}M`);
  }

  if (details.length === 0) details.push("筹码分布数据正常");
  score = Math.max(0, Math.min(100, score));

  return { name: "筹码结构", score, verdict: toVerdict(score), details };
}

export function scoreContractSecurity(goplus: GoPlusTokenSecurity, chain?: string, helius?: HeliusEnrichedData | null, cmc?: CmcTokenData | null): DimensionScore {
  if (!goplus || Object.keys(goplus).length === 0) {
    if (chain === "solana" && helius) {
      const details: string[] = [];
      let score = 60;
      if (helius.mintAuthority) { score -= 25; details.push("Mint 权限未放弃"); }
      if (helius.freezeAuthority) { score -= 20; details.push("Freeze 权限未放弃"); }
      const pastTokens = helius.creatorHistory?.totalTokensCreated || 0;
      if (pastTokens > 5) { score -= 15; details.push(`创建者曾发 ${pastTokens} 个代币（高频发币）`); }
      if (details.length === 0) details.push("Helius 数据未发现高危权限");
      details.push("RugCheck 无法分析此代币，仅基于 Helius 链上权限评估");
      return { name: "合约安全", score: Math.max(0, score), verdict: toVerdict(Math.max(0, score)), details };
    }
    const msg = chain === "solana"
      ? "RugCheck / GoPlus / Helius 均无法获取该代币安全数据"
      : "合约安全数据暂不可用（Etherscan 和 GoPlus 均未收录）";
    return { name: "合约安全", score: 50, verdict: "yellow", details: [msg] };
  }

  let score = 100;
  const details: string[] = [];

  if (goplus.is_open_source !== "1") { score -= 30; details.push("合约未开源"); }
  if (goplus.is_proxy === "1") { score -= 20; details.push("可升级代理合约"); }
  if (goplus.is_mintable === "1") {
    const mintInfo = analyzeMintStatus(goplus, cmc);
    if (mintInfo.riskLevel === "high") { score -= 20; details.push(`${mintInfo.label}：${mintInfo.detail}`); }
    else if (mintInfo.riskLevel === "medium") { score -= 10; details.push(`${mintInfo.label}：${mintInfo.detail}`); }
    else { score -= 5; details.push(`${mintInfo.label}：${mintInfo.detail}`); }
  }
  if (goplus.owner_change_balance === "1") { score -= 25; details.push("Owner 可修改余额"); }
  if (goplus.can_take_back_ownership === "1") { score -= 15; details.push("可夺回 Owner 权限"); }
  if (goplus.selfdestruct === "1") { score -= 20; details.push("合约含自毁函数"); }
  if (goplus.is_blacklisted === "1") { score -= 10; details.push("含黑名单机制"); }

  const buyTax = parseFloat(goplus.buy_tax || "0");
  if (buyTax > 0.05) { score -= 15; details.push(`买入税 ${(buyTax * 100).toFixed(1)}%`); }

  if (details.length === 0) details.push("未发现已知高危合约风险");
  score = Math.max(0, score);

  return { name: "合约安全", score, verdict: toVerdict(score), details };
}

export function scoreTokenDistribution(goplus: GoPlusTokenSecurity, pair: DexScreenerPair | null, chain?: string): DimensionScore {
  if (!goplus || Object.keys(goplus).length === 0) {
    const details: string[] = [];
    let score = 50;

    if (chain === "solana") {
      details.push("RugCheck 无法分析此代币，筹码数据有限");
    } else {
      details.push("筹码分布数据暂不可用");
    }

    if (pair?.txns?.h24) {
      const total = pair.txns.h24.buys + pair.txns.h24.sells;
      if (total > 1000) { score = 65; details.push(`24h 交易笔数 ${total}，活跃度较高`); }
      else if (total > 100) { score = 55; details.push(`24h 交易笔数 ${total}`); }
    }
    if (pair?.marketCap && pair.marketCap > 10_000_000) {
      details.push(`市值 $${(pair.marketCap / 1_000_000).toFixed(0)}M`);
    }

    return { name: "筹码结构", score, verdict: toVerdict(score), details };
  }

  let score = 100;
  const details: string[] = [];

  const top10 = parseFloat(goplus.top_10_holder_rate || "0");
  if (top10 > 0.5) { score -= 40; details.push(`Top10 持仓 ${(top10 * 100).toFixed(1)}%，高度集中`); }
  else if (top10 > 0.2) { score -= 15; details.push(`Top10 持仓 ${(top10 * 100).toFixed(1)}%`); }

  const creatorPct = parseFloat(goplus.creator_percent || "0");
  if (creatorPct > 0.1) { score -= 25; details.push(`创建者持仓 ${(creatorPct * 100).toFixed(1)}%`); }

  const holderCount = parseInt(goplus.holder_count || "0");
  if (holderCount === 0) { /* 数据缺失，不扣分也不展示 */ }
  else if (holderCount < 50) { score -= 20; details.push(`持有人数仅 ${holderCount}`); }
  else if (holderCount < 200) { score -= 10; details.push(`持有人数 ${holderCount}`); }

  if (details.length === 0) details.push("筹码分布相对健康");
  score = Math.max(0, score);

  return { name: "筹码结构", score, verdict: toVerdict(score), details };
}

export function scoreLiquidityHealth(pair: DexScreenerPair | null): DimensionScore {
  let score = 100;
  const details: string[] = [];

  if (!pair) {
    return { name: "流动性健康度", score: 0, verdict: "red", details: ["未找到交易对数据"] };
  }

  const liqUsd = pair.liquidity?.usd || 0;
  if (liqUsd < 5000) { score -= 50; details.push(`流动性仅 $${liqUsd.toLocaleString()}`); }
  else if (liqUsd < 30000) { score -= 20; details.push(`流动性 $${liqUsd.toLocaleString()}`); }

  const fdv = pair.fdv || 0;
  if (fdv > 0 && liqUsd > 0) {
    const mcLiqRatio = fdv / liqUsd;
    if (mcLiqRatio > 50) { score -= 30; details.push(`市值/流动性比 ${mcLiqRatio.toFixed(0)}x，极端虚高`); }
    else if (mcLiqRatio > 20) { score -= 15; details.push(`市值/流动性比 ${mcLiqRatio.toFixed(0)}x`); }
  }

  const buys24 = pair.txns?.h24?.buys || 0;
  const sells24 = pair.txns?.h24?.sells || 0;
  if (buys24 + sells24 > 0) {
    const buyRatio = buys24 / (buys24 + sells24);
    if (buyRatio < 0.3) { score -= 15; details.push(`24h 买入占比仅 ${(buyRatio * 100).toFixed(0)}%，卖压明显`); }
  }

  if (details.length === 0) details.push("流动性指标正常");
  score = Math.max(0, score);

  return { name: "流动性健康度", score, verdict: toVerdict(score), details };
}

export function scoreSmartMoney(pair: DexScreenerPair | null, birdeye: BirdeyeTopTradersResult | null): DimensionScore {
  const details: string[] = [];
  let score = 50;

  if (!pair && !birdeye) {
    return { name: "聪明钱资金流", score: 30, verdict: "yellow", details: ["数据暂缺"] };
  }

  // Birdeye Top Traders data
  if (birdeye) {
    const { profitableCount, totalTraders, sniperCount, insiderCount, devCount, topPnl, avgPnl } = birdeye;

    // Insider/dev activity is a red flag
    if (insiderCount > 0) {
      score -= 20;
      details.push(`发现 ${insiderCount} 个内幕地址参与交易`);
    }
    if (devCount > 0) {
      score -= 10;
      details.push(`Dev 钱包活跃交易中`);
    }

    // Sniper presence
    if (sniperCount > 5) {
      score -= 10;
      details.push(`${sniperCount} 个狙击手地址参与，机器人活动密集`);
    } else if (sniperCount > 0) {
      details.push(`${sniperCount} 个狙击手地址参与`);
    }

    // Profitability signal
    const profitRate = totalTraders > 0 ? profitableCount / totalTraders : 0;
    if (profitRate > 0.7) {
      score += 15;
      details.push(`Top 交易者 ${(profitRate * 100).toFixed(0)}% 盈利，聪明钱看涨`);
    } else if (profitRate < 0.3) {
      score -= 10;
      details.push(`Top 交易者仅 ${(profitRate * 100).toFixed(0)}% 盈利，多数亏损`);
    } else {
      details.push(`Top 交易者盈利率 ${(profitRate * 100).toFixed(0)}%`);
    }

    // Top PnL
    if (topPnl > 10000) {
      details.push(`最高盈利 $${(topPnl / 1000).toFixed(1)}k`);
    } else if (topPnl > 0) {
      details.push(`最高盈利 $${topPnl.toFixed(0)}`);
    }

    if (avgPnl < -500) {
      score -= 5;
      details.push(`平均亏损 $${Math.abs(avgPnl).toFixed(0)}，多数人高位接盘`);
    }
  } else {
    // Fallback: DEXScreener volume spike
    if (pair) {
      const vol5m = pair.volume?.m5 || 0;
      const vol1h = pair.volume?.h1 || 0;
      if (vol5m > vol1h * 0.5 && vol1h > 0) {
        score += 15;
        details.push("5 分钟成交量异常放大，短期资金涌入");
      }
    }
    const birdeyeConfigured = !!process.env.BIRDEYE_API_KEY;
    if (!birdeyeConfigured) {
      details.push("Birdeye API 未配置，仅基于成交量推断");
    } else {
      details.push("Birdeye 未获取到该代币 Top Traders 数据，仅基于成交量推断");
    }
  }

  score = Math.max(0, Math.min(100, score));
  return { name: "聪明钱资金流", score, verdict: toVerdict(score), details };
}

export function scoreNarrative(pair: DexScreenerPair | null, narrativeData?: NarrativeAnalysis): DimensionScore {
  const details: string[] = [];
  let score = 50;

  if (!pair || !narrativeData) {
    return { name: "叙事与热度", score: 30, verdict: "yellow", details: ["数据暂缺"] };
  }

  // Sub-dimension 1: Meta identification (30%)
  let metaScore = 50;
  if (narrativeData.meta !== "未分类") {
    metaScore = 60;
    details.push(`板块：${narrativeData.meta}`);
  } else {
    metaScore = 30;
    details.push("未识别到明确叙事板块");
  }
  if (narrativeData.metaHeat === "overheated") { metaScore = 40; details.push("板块过热，跟风盘泛滥"); }
  else if (narrativeData.metaHeat === "hot") { metaScore = 75; details.push("板块热度高"); }
  else if (narrativeData.metaHeat === "cold") { metaScore = 25; }

  // Sub-dimension 2: Acceleration (40%)
  let accelScore = 50;
  if (narrativeData.acceleration > 5) { accelScore = 85; }
  else if (narrativeData.acceleration > 3) { accelScore = 75; }
  else if (narrativeData.acceleration > 1.5) { accelScore = 60; }
  else if (narrativeData.acceleration < 0.3) { accelScore = 15; }
  else if (narrativeData.acceleration < 0.5) { accelScore = 30; }
  details.push(`加速度 ${narrativeData.acceleration}x - ${narrativeData.accelerationLabel}`);

  // Boost signal
  if (narrativeData.boostAmount > 0) {
    accelScore += 10;
    details.push(`有付费推广 ($${narrativeData.boostAmount})`);
  }

  // Sub-dimension 3: Lifecycle stage (30%)
  let stageScore = 50;
  if (narrativeData.stage === "sprouting") stageScore = 40;
  else if (narrativeData.stage === "fermenting") stageScore = 70;
  else if (narrativeData.stage === "fomo") stageScore = 55;
  else if (narrativeData.stage === "declining") stageScore = 25;
  else if (narrativeData.stage === "dead") stageScore = 10;
  details.push(`${narrativeData.stageLabel}：${narrativeData.stageReason}`);

  // Confidence note
  if (narrativeData.confidence === "low") {
    details.push("⚠ 置信度低：基于有限信号");
  }

  // Weighted total
  score = Math.round(metaScore * 0.3 + accelScore * 0.4 + stageScore * 0.3);
  score = Math.max(0, Math.min(100, score));

  // Social links bonus
  const hasSocials = pair.info?.socials && pair.info.socials.length > 0;
  if (hasSocials) { score = Math.min(100, score + 5); }
  else { score = Math.max(0, score - 5); details.push("无社交媒体链接"); }

  return { name: "叙事与热度", score, verdict: toVerdict(score), details };
}

export async function buildReport(
  address: string,
  chain: string,
  goplus: GoPlusTokenSecurity,
  pair: DexScreenerPair | null,
  rugcheck: RugCheckSummary | null,
  solscan: SolscanEnrichedData | null,
  birdeye: BirdeyeTopTradersResult | null = null,
  helius: HeliusEnrichedData | null = null,
  cmc: CmcTokenData | null = null
): Promise<TokenReport> {
  const veto = checkVeto(goplus, cmc);
  const narrativeData = await analyzeNarrative(pair, address, chain);

  // Use RugCheck for Solana when available, GoPlus for other chains
  const useRugCheck = chain === "solana" && rugcheck !== null;

  const dimensions = {
    contractSecurity: useRugCheck
      ? scoreContractSecurityFromRugCheck(rugcheck!, helius)
      : scoreContractSecurity(goplus, chain, helius, cmc),
    tokenDistribution: useRugCheck
      ? scoreTokenDistributionFromRugCheck(rugcheck!, pair, solscan)
      : scoreTokenDistribution(goplus, pair, chain),
    liquidityHealth: scoreLiquidityHealth(pair),
    smartMoney: scoreSmartMoney(pair, birdeye),
    narrative: scoreNarrative(pair, narrativeData),
  };

  let overallScore = 0;
  if (veto.vetoed) {
    overallScore = 0;
  } else {
    overallScore = Math.round(
      dimensions.contractSecurity.score * WEIGHTS.contractSecurity +
      dimensions.tokenDistribution.score * WEIGHTS.tokenDistribution +
      dimensions.liquidityHealth.score * WEIGHTS.liquidityHealth +
      dimensions.smartMoney.score * WEIGHTS.smartMoney +
      dimensions.narrative.score * WEIGHTS.narrative
    );
  }

  const overallVerdict: Verdict = veto.vetoed ? "red" : toVerdict(overallScore);

  return {
    address,
    chain,
    symbol: pair?.baseToken?.symbol || (goplus as { token_symbol?: string }).token_symbol || "UNKNOWN",
    name: pair?.baseToken?.name || (goplus as { token_name?: string }).token_name || "Unknown Token",
    timestamp: Date.now(),
    veto,
    overallVerdict,
    overallScore,
    dimensions,
    rawData: { goplus: goplus as unknown as Record<string, unknown>, dexscreener: pair as unknown as Record<string, unknown> },
  };
}
