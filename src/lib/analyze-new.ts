import { fetchGmgnSecurity, type GmgnSecurity } from "./gmgn";
import { fetchBlockscoutToken, fetchBlockscoutHolderRisk } from "./blockscout";
import { fetchDexScreenerPrice } from "./data-fetcher";
import { buildNewListingFeatures, type NewListingFeatures } from "./newlisting-features";

/**
 * 打新 (new-listing) hazard scanner. Goal is排雷, NOT price prediction.
 * Score starts at 100 and deducts for danger/warn/unknown.
 * safe 仅当无 danger、无 unknown、无 warn 且分数够高。
 */

export interface NewRiskCheck {
  key: string;
  label: string;
  status: "ok" | "warn" | "danger" | "unknown";
  detail: string;
  impact: string;
}

export interface NewListingAnalysis {
  symbol: string;
  name: string;
  chain: string;
  address: string;
  ageTier: "d1" | "d3" | "d7";
  price: number | null;
  liquidity: number | null;
  checks: NewRiskCheck[];
  riskScore: number; // 0-100, higher = safer
  riskVerdict: "safe" | "caution" | "high_risk";
  dangerCount: number;
  warnCount: number;
  unknownCount: number;
  dataSource: "gmgn" | "blockscout" | "none";
  summary: string;
  features: NewListingFeatures;
}

interface DexMarket {
  liquidity: number | null;
  volume24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
}

const pct = (v: number | null): string => (v == null ? "?" : `${(v * 100).toFixed(0)}%`);

const DEX_BASE = "https://api.dexscreener.com";

async function fetchDexMarket(address: string): Promise<DexMarket | null> {
  try {
    const res = await fetch(`${DEX_BASE}/latest/dex/tokens/${address}`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const pairs = json?.pairs || [];
    if (pairs.length === 0) return null;
    const p = pairs.sort(
      (a: { liquidity?: { usd?: number } }, b: { liquidity?: { usd?: number } }) =>
        (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0)
    )[0];
    return {
      liquidity: p.liquidity?.usd ?? null,
      volume24h: p.volume?.h24 ?? null,
      buys24h: p.txns?.h24?.buys ?? null,
      sells24h: p.txns?.h24?.sells ?? null,
    };
  } catch {
    return null;
  }
}

/** Build the core排雷 checks from GMGN security data. */
function buildGmgnChecks(sec: GmgnSecurity): NewRiskCheck[] {
  const checks: NewRiskCheck[] = [];

  // 1. Honeypot / tax
  {
    let status: NewRiskCheck["status"] = "ok";
    const notes: string[] = [];
    if (sec.isHoneypot) {
      status = "danger";
      notes.push("检测为貔貅（可能无法卖出）");
    }
    const sell = sec.sellTax != null ? sec.sellTax : null;
    const buy = sec.buyTax != null ? sec.buyTax : null;
    if (sell != null && sell > 0.1) {
      status = status === "danger" ? "danger" : "warn";
      notes.push(`卖出税 ${pct(sell)}`);
    }
    if (buy != null && buy > 0.1) {
      if (status !== "danger") status = "warn";
      notes.push(`买入税 ${pct(buy)}`);
    }
    if (sec.isHoneypot == null && sell == null && buy == null) {
      status = "unknown";
      notes.push("税/貔貅数据缺失");
    } else if (notes.length === 0) {
      notes.push("可正常买卖，无异常税");
    }
    checks.push({
      key: "honeypot",
      label: "貔貅/交易税",
      status,
      detail: notes.join("；"),
      impact:
        status === "danger"
          ? "可能买了卖不掉，本金归零风险"
          : status === "warn"
            ? "高额税会持续吃掉本金"
            : status === "unknown"
              ? "无法验证买卖是否畅通"
              : "买卖顺畅，无税务陷阱",
    });
  }

  // 2. Contract authority — mint/freeze not renounced = danger
  {
    let status: NewRiskCheck["status"] = "ok";
    const notes: string[] = [];
    const mintUnknown = sec.renouncedMint == null;
    const freezeUnknown = sec.renouncedFreeze == null;
    if (sec.renouncedMint === false) {
      status = "danger";
      notes.push("Mint 权限未放弃（可增发）");
    }
    if (sec.renouncedFreeze === false) {
      status = "danger";
      notes.push("Freeze 权限未放弃（可冻结）");
    }
    if (status === "ok" && mintUnknown && freezeUnknown) {
      status = "unknown";
      notes.push("Mint/Freeze 状态未知");
    } else if (notes.length === 0) {
      notes.push("Mint/Freeze 权限已放弃或不适用");
    }
    checks.push({
      key: "authority",
      label: "合约权限",
      status,
      detail: notes.join("；"),
      impact:
        status === "danger"
          ? "项目方仍可增发或冻结，高集权风险"
          : status === "unknown"
            ? "无法确认权限是否放弃"
            : "无增发/冻结集权风险",
    });
  }

  // 3. Holder concentration
  {
    let status: NewRiskCheck["status"] = "ok";
    const notes: string[] = [];
    if (sec.top10HolderRate != null) {
      if (sec.top10HolderRate > 0.7) {
        status = "danger";
        notes.push(`Top10 持仓 ${pct(sec.top10HolderRate)}（高度集中）`);
      } else if (sec.top10HolderRate > 0.5) {
        status = "warn";
        notes.push(`Top10 持仓 ${pct(sec.top10HolderRate)}`);
      } else {
        notes.push(`Top10 持仓 ${pct(sec.top10HolderRate)}`);
      }
    }
    if (sec.devHoldingRate != null && sec.devHoldingRate > 0.1) {
      if (status !== "danger") status = "warn";
      notes.push(`Dev 持仓 ${pct(sec.devHoldingRate)}`);
    }
    if (sec.top10HolderRate == null && sec.devHoldingRate == null) {
      status = "unknown";
      notes.push("持仓分布数据不足");
    } else if (notes.length === 0) {
      notes.push("持仓分布正常");
    }
    checks.push({
      key: "concentration",
      label: "筹码集中度",
      status,
      detail: notes.join("；"),
      impact:
        status === "danger"
          ? "少数地址控盘，随时可砸盘"
          : status === "warn"
            ? "筹码偏集中，注意砸盘风险"
            : status === "unknown"
              ? "无法评估控盘风险"
              : "筹码相对分散",
    });
  }

  // 4. Insider / bundler / sniper
  {
    let status: NewRiskCheck["status"] = "ok";
    const notes: string[] = [];
    const hasAny =
      sec.ratTraderRate != null || sec.bundlerRate != null || sec.sniperCount != null;
    if (sec.ratTraderRate != null && sec.ratTraderRate > 0.05) {
      status = "danger";
      notes.push(`老鼠仓占比 ${pct(sec.ratTraderRate)}`);
    }
    if (sec.bundlerRate != null && sec.bundlerRate > 0.1) {
      if (status !== "danger") status = "warn";
      notes.push(`捆绑买入占比 ${pct(sec.bundlerRate)}`);
    }
    if (sec.sniperCount != null && sec.sniperCount > 20) {
      if (status !== "danger") status = "warn";
      notes.push(`狙击机器人 ${sec.sniperCount} 个`);
    }
    if (!hasAny) {
      status = "unknown";
      notes.push("老鼠仓/捆绑/狙击数据缺失");
    } else if (notes.length === 0) {
      notes.push("无明显老鼠仓/捆绑/狙击");
    }
    checks.push({
      key: "insider",
      label: "老鼠仓/捆绑/狙击",
      status,
      detail: notes.join("；"),
      impact:
        status === "danger"
          ? "内部人预埋筹码，散户接盘概率高"
          : status === "warn"
            ? "存在捆绑或狙击，早期抛压大"
            : status === "unknown"
              ? "无法验证内部预埋"
              : "无内部预埋迹象",
    });
  }

  // 5. Wash trading / rug — wash = danger
  {
    let status: NewRiskCheck["status"] = "ok";
    const notes: string[] = [];
    if (sec.isWashTrading) {
      status = "danger";
      notes.push("检测到疑似对倒刷量");
    }
    if (sec.rugRatio != null && sec.rugRatio > 0.5) {
      status = "danger";
      notes.push(`Rug 特征分 ${pct(sec.rugRatio)}`);
    } else if (sec.rugRatio != null && sec.rugRatio > 0.3) {
      if (status !== "danger") status = "warn";
      notes.push(`Rug 特征分 ${pct(sec.rugRatio)}`);
    }
    if (sec.smartDegenCount != null && sec.smartDegenCount > 0) {
      notes.push(`聪明钱 ${sec.smartDegenCount} 个在场`);
    }
    if (sec.isWashTrading == null && sec.rugRatio == null) {
      status = "unknown";
      notes.push("对倒/rug 数据缺失");
    } else if (notes.length === 0) {
      notes.push("无对倒/rug 特征");
    }
    checks.push({
      key: "wash_rug",
      label: "对倒/Rug 特征",
      status,
      detail: notes.join("；"),
      impact:
        status === "danger"
          ? "刷量或 rug 特征明显，跑路/接盘风险高"
          : status === "warn"
            ? "疑似刷量或 rug 倾向"
            : status === "unknown"
              ? "无法验证刷量/rug"
              : "无刷量或 rug 迹象",
    });
  }

  // 6. Social / website
  {
    const tw = sec.socials?.twitter?.trim() || null;
    const tg = sec.socials?.telegram?.trim() || null;
    const web = sec.socials?.website?.trim() || null;
    const hasAny = !!(tw || tg || web);
    // GMGN always returns the socials object; empty means no presence.
    const status: NewRiskCheck["status"] = hasAny ? "ok" : "warn";
    const parts: string[] = [];
    if (tw) parts.push("Twitter");
    if (tg) parts.push("Telegram");
    if (web) parts.push("官网");
    checks.push({
      key: "social",
      label: "社交/官网",
      status,
      detail: hasAny ? `已披露：${parts.join("、")}` : "无 Twitter / Telegram / 官网",
      impact: hasAny ? "具备基础对外门面" : "无公开社媒门面，信息与责任追溯弱",
    });
  }

  return checks;
}

function buildLiquidityCheck(
  liquidity: number | null,
  fromDex: boolean
): NewRiskCheck {
  if (liquidity == null) {
    return {
      key: "liquidity",
      label: "流动性深度",
      status: "unknown",
      detail: "流动性数据缺失",
      impact: "无法评估撤池/砸盘空间",
    };
  }
  let status: NewRiskCheck["status"] = "ok";
  if (liquidity < 5000) status = "danger";
  else if (liquidity < 30000) status = "warn";
  return {
    key: "liquidity",
    label: "流动性深度",
    status,
    detail: `池子约 $${Math.round(liquidity).toLocaleString()}${fromDex ? "（DexScreener）" : ""}`,
    impact:
      status === "danger"
        ? "流动性极薄，易被砸穿或撤池"
        : status === "warn"
          ? "流动性偏薄，滑点与砸盘风险较高"
          : "流动性尚可",
  };
}

function buildVolumeCheck(dex: DexMarket | null): NewRiskCheck {
  if (!dex || (dex.volume24h == null && dex.buys24h == null && dex.sells24h == null)) {
    return {
      key: "volume_flow",
      label: "成交量/买卖比",
      status: "unknown",
      detail: "成交与买卖笔数数据缺失",
      impact: "无法辨别刷量或单边抛压",
    };
  }

  let status: NewRiskCheck["status"] = "ok";
  const notes: string[] = [];
  const buys = dex.buys24h ?? 0;
  const sells = dex.sells24h ?? 0;
  const txns = buys + sells;

  if (dex.volume24h != null && dex.liquidity != null && dex.liquidity > 0) {
    const turnover = dex.volume24h / dex.liquidity;
    if (turnover >= 20) {
      status = "warn";
      notes.push(`量/流动性 ${turnover.toFixed(1)}x 异常高，疑似刷量`);
    } else if (turnover < 0.05 && dex.volume24h > 0) {
      status = "warn";
      notes.push(`量/流动性仅 ${turnover.toFixed(2)}x，热度虚`);
    } else {
      notes.push(`量/流动性 ${turnover.toFixed(1)}x`);
    }
  }

  if (txns >= 20 && buys > 0 && sells / buys > 3) {
    status = "warn";
    notes.push(`买卖比 卖${sells}/买${buys}，抛压偏重`);
  } else if (txns >= 20) {
    notes.push(`24h 买${buys}/卖${sells}`);
  }

  if (notes.length === 0) {
    if (dex.volume24h != null) notes.push(`24h 成交约 $${Math.round(dex.volume24h).toLocaleString()}`);
    else notes.push("成交数据有限");
  }

  return {
    key: "volume_flow",
    label: "成交量/买卖比",
    status,
    detail: notes.join("；"),
    impact:
      status === "warn"
        ? "成交结构异常，真实需求存疑或抛压大"
        : "成交结构未见明显异常",
  };
}

/** Degraded checks for Robinhood via Blockscout (holder concentration only). */
async function buildBlockscoutChecks(chain: string, address: string): Promise<NewRiskCheck[]> {
  const token = await fetchBlockscoutToken(chain, address);
  const risk = await fetchBlockscoutHolderRisk(chain, address, token?.totalSupply ?? undefined);
  const checks: NewRiskCheck[] = [];

  if (risk?.top10HolderRate != null) {
    let status: NewRiskCheck["status"] = "ok";
    if (risk.top10HolderRate > 0.7) status = "danger";
    else if (risk.top10HolderRate > 0.5) status = "warn";
    checks.push({
      key: "concentration",
      label: "筹码集中度（链上）",
      status,
      detail: `Top10 持仓 ${pct(risk.top10HolderRate)}（采样 ${risk.holdersSampled} 名持有人，其中 ${risk.contractHoldersInTop} 个为合约）`,
      impact: status === "danger" ? "少数地址控盘，随时可砸盘" : status === "warn" ? "筹码偏集中" : "筹码相对分散",
    });
  }
  checks.push({
    key: "coverage",
    label: "数据覆盖",
    status: "unknown",
    detail: "Robinhood 为新链，GoPlus/DEXScreener 暂未覆盖，仅能提供链上基础持仓分析",
    impact: "貔貅/税率等合约级风险暂无法验证，请格外谨慎",
  });
  return checks;
}

function scoreChecks(checks: NewRiskCheck[]): {
  score: number;
  verdict: "safe" | "caution" | "high_risk";
  danger: number;
  warn: number;
  unknown: number;
} {
  let danger = 0;
  let warn = 0;
  let unknown = 0;
  for (const c of checks) {
    if (c.status === "danger") danger++;
    else if (c.status === "warn") warn++;
    else if (c.status === "unknown") unknown++;
  }
  const score = Math.max(0, 100 - danger * 30 - warn * 12 - unknown * 18);
  let verdict: "safe" | "caution" | "high_risk";
  if (danger >= 1 || score < 45) verdict = "high_risk";
  else if (warn >= 1 || unknown >= 1 || score < 75) verdict = "caution";
  else verdict = "safe";
  return { score, verdict, danger, warn, unknown };
}

export async function analyzeNewListing(input: {
  chain: string;
  address: string;
  symbol: string;
  name: string;
  ageTier: "d1" | "d3" | "d7";
  price?: number | null;
  liquidity?: number | null;
  source?: string | null;
  discoverScore?: number | null;
}): Promise<NewListingAnalysis> {
  let checks: NewRiskCheck[] = [];
  let dataSource: "gmgn" | "blockscout" | "none" = "none";
  let sec: GmgnSecurity | null = null;

  if (input.chain === "robinhood") {
    checks = await buildBlockscoutChecks(input.chain, input.address);
    dataSource = checks.length > 0 ? "blockscout" : "none";
  } else {
    sec = await fetchGmgnSecurity(input.chain, input.address);
    if (sec) {
      checks = buildGmgnChecks(sec);
      dataSource = "gmgn";
    } else {
      checks = await buildBlockscoutChecks(input.chain, input.address);
      dataSource = checks.length > 0 ? "blockscout" : "none";
    }
  }

  if (checks.length === 0) {
    checks = [
      {
        key: "no_data",
        label: "数据缺失",
        status: "unknown",
        detail: "各数据源均未返回该代币的链上风险数据",
        impact: "无法验证风险，等同于最高不确定性，谨慎对待",
      },
    ];
  }

  const dex = await fetchDexMarket(input.address);
  const liq = dex?.liquidity ?? input.liquidity ?? null;
  checks.push(buildLiquidityCheck(liq, dex?.liquidity != null));
  checks.push(buildVolumeCheck(dex));

  const { score, verdict, danger, warn, unknown } = scoreChecks(checks);
  const verdictLabel = verdict === "safe" ? "相对安全" : verdict === "caution" ? "需谨慎" : "高危";

  let price = input.price ?? null;
  if (price == null || price <= 0) {
    price = await fetchDexScreenerPrice(input.address);
  }

  const features = buildNewListingFeatures({
    ageTier: input.ageTier,
    source: input.source,
    discoverScore: input.discoverScore,
    dataSource,
    price: price ?? null,
    liquidity: liq,
    volume24h: dex?.volume24h ?? null,
    buys24h: dex?.buys24h ?? null,
    sells24h: dex?.sells24h ?? null,
    sec,
    riskScore: score,
    riskVerdict: verdict,
    dangerCount: danger,
    warnCount: warn,
    unknownCount: unknown,
    checks,
  });

  return {
    symbol: input.symbol,
    name: input.name,
    chain: input.chain,
    address: input.address,
    ageTier: input.ageTier,
    price: price ?? null,
    liquidity: liq,
    checks,
    riskScore: score,
    riskVerdict: verdict,
    dangerCount: danger,
    warnCount: warn,
    unknownCount: unknown,
    dataSource,
    features,
    summary: `${input.symbol}（上线≤${input.ageTier.slice(1)}天）排雷评分 ${score}/100，判定「${verdictLabel}」：${danger} 高危 / ${warn} 警告 / ${unknown} 未知。仅排雷参考，不预测涨跌。`,
  };
}
