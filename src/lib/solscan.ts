export interface SolscanTokenMeta {
  supply: string;
  decimals: number;
  symbol: string;
  name: string;
  holder: number;
}

export interface SolscanHolderItem {
  address: string;
  amount: number;
  decimals: number;
  owner: string;
  rank: number;
  value: number;
  percentage: number;
}

export interface SolscanHolderResponse {
  total: number;
  items: SolscanHolderItem[];
}

function getSolscanKey(): string { return process.env.SOLSCAN_API_KEY || ""; }
const BASE = "https://pro-api.solscan.io/v2.0";

async function solscanGet<T>(path: string): Promise<T | null> {
  if (!getSolscanKey()) return null;
  try {
    const res = await fetch(`${BASE}${path}`, {
      headers: { accept: "application/json", token: getSolscanKey() },
      next: { revalidate: 60 },
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json.data ?? json;
  } catch {
    return null;
  }
}

export async function fetchSolscanMeta(address: string): Promise<SolscanTokenMeta | null> {
  return solscanGet<SolscanTokenMeta>(`/token/meta?address=${address}`);
}

export async function fetchSolscanHolders(address: string): Promise<SolscanHolderResponse | null> {
  return solscanGet<SolscanHolderResponse>(`/token/holders?address=${address}&page=1&page_size=10`);
}

export interface SolscanEnrichedData {
  holderCount: number;
  topHolders: SolscanHolderItem[];
  top10Pct: number;
}

export async function fetchSolscanData(address: string): Promise<SolscanEnrichedData | null> {
  const [meta, holders] = await Promise.all([
    fetchSolscanMeta(address),
    fetchSolscanHolders(address),
  ]);

  if (!meta && !holders) return null;

  const holderCount = holders?.total || meta?.holder || 0;
  const topHolders = holders?.items || [];
  const top10Pct = topHolders.reduce((sum, h) => sum + (h.percentage || 0), 0);

  return { holderCount, topHolders, top10Pct };
}
