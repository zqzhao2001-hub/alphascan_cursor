import caseData from "./case-data.json";
import type { GoPlusTokenSecurity, DexScreenerPair } from "./types";

interface CaseRecord {
  name: string;
  chain: string;
  features: { sell_tax: number; lp_locked: boolean; top10_rate: number; age_hours: number; holder_count: number };
  outcome: string;
  days_to_death: number;
  description: string;
}

interface MatchResult {
  case: CaseRecord;
  similarity: number;
}

function extractFeatures(goplus: GoPlusTokenSecurity, pair: DexScreenerPair | null) {
  const sellTax = parseFloat(goplus.sell_tax || "0");
  const lpLocked = goplus.lp_holders?.some((lp) => lp.is_locked === 1) || false;
  const top10Rate = parseFloat(goplus.top_10_holder_rate || "0");
  const holderCount = parseInt(goplus.holder_count || "0");
  const ageHours = pair ? (Date.now() - (pair.pairCreatedAt || Date.now())) / (1000 * 60 * 60) : 0;

  return { sell_tax: sellTax, lp_locked: lpLocked, top10_rate: top10Rate, age_hours: ageHours, holder_count: holderCount };
}

function calcSimilarity(
  a: { sell_tax: number; lp_locked: boolean; top10_rate: number; age_hours: number; holder_count: number },
  b: { sell_tax: number; lp_locked: boolean; top10_rate: number; age_hours: number; holder_count: number }
): number {
  let score = 0;
  let maxScore = 0;

  // Sell tax similarity (weight: 3)
  maxScore += 3;
  if (Math.abs(a.sell_tax - b.sell_tax) < 0.05) score += 3;
  else if (Math.abs(a.sell_tax - b.sell_tax) < 0.2) score += 1.5;

  // LP locked match (weight: 2)
  maxScore += 2;
  if (a.lp_locked === b.lp_locked) score += 2;

  // Top10 rate (weight: 2)
  maxScore += 2;
  if (Math.abs(a.top10_rate - b.top10_rate) < 0.1) score += 2;
  else if (Math.abs(a.top10_rate - b.top10_rate) < 0.25) score += 1;

  // Age similarity (weight: 1) - log scale
  maxScore += 1;
  const logAgeA = Math.log10(Math.max(a.age_hours, 0.1));
  const logAgeB = Math.log10(Math.max(b.age_hours, 0.1));
  if (Math.abs(logAgeA - logAgeB) < 0.5) score += 1;
  else if (Math.abs(logAgeA - logAgeB) < 1) score += 0.5;

  // Holder count (weight: 1) - log scale
  maxScore += 1;
  const logHolderA = Math.log10(Math.max(a.holder_count, 1));
  const logHolderB = Math.log10(Math.max(b.holder_count, 1));
  if (Math.abs(logHolderA - logHolderB) < 0.5) score += 1;
  else if (Math.abs(logHolderA - logHolderB) < 1) score += 0.5;

  return score / maxScore;
}

export function findSimilarCases(
  goplus: GoPlusTokenSecurity,
  pair: DexScreenerPair | null,
  topN: number = 3
): MatchResult[] {
  const features = extractFeatures(goplus, pair);
  const cases = caseData as CaseRecord[];

  const results: MatchResult[] = cases.map((c) => ({
    case: c,
    similarity: calcSimilarity(features, c.features),
  }));

  results.sort((a, b) => b.similarity - a.similarity);
  return results.slice(0, topN).filter((r) => r.similarity > 0.3);
}

export function formatCaseMatch(matches: MatchResult[]): string {
  if (matches.length === 0) return "当前特征暂无高相似度历史案例匹配";

  const top = matches[0];
  const pct = Math.round(top.similarity * 100);
  let result = `与「${top.case.name}」相似度 ${pct}%：${top.case.description}`;

  if (top.case.days_to_death < 0) {
    result += "（项目仍存活，但存在持续风险）";
  } else if (top.case.days_to_death <= 1) {
    result += `（从发现问题到归零仅 ${top.case.days_to_death} 天）`;
  } else {
    result += `（${top.case.days_to_death} 天内归零）`;
  }

  return result;
}
