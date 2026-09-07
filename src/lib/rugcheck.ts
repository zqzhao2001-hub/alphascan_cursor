export interface RugCheckSummary {
  tokenProgram: string;
  tokenType: string;
  risks: Array<{
    name: string;
    value: string;
    description: string;
    score: number;
    level: "danger" | "warn" | "info" | "good";
  }>;
  score: number;
  score_normalised: number;
  lpLockedPct: number;
}

export async function fetchRugCheck(address: string): Promise<RugCheckSummary | null> {
  try {
    const res = await fetch(
      `https://api.rugcheck.xyz/v1/tokens/${address}/report/summary`,
      { next: { revalidate: 60 } }
    );
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
