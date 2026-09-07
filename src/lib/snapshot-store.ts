import { storage } from "./storage";

interface Snapshot {
  address: string;
  chain: string;
  timestamp: number;
  holderCount: number;
  volume24h: number;
  liquidityUsd: number;
  priceUsd: string;
  buys24h: number;
  sells24h: number;
}

const STORAGE_KEY = "snapshots";
const MAX_SNAPSHOTS = 5000;

async function readStore(): Promise<Snapshot[]> {
  return (await storage.get<Snapshot[]>(STORAGE_KEY)) || [];
}

async function writeStore(snapshots: Snapshot[]): Promise<void> {
  const trimmed = snapshots.slice(-MAX_SNAPSHOTS);
  await storage.set(STORAGE_KEY, trimmed);
}

export async function saveSnapshot(snapshot: Snapshot): Promise<void> {
  const store = await readStore();
  store.push(snapshot);
  await writeStore(store);
}

export async function getSnapshots(address: string, chain: string): Promise<Snapshot[]> {
  const store = await readStore();
  return store.filter(
    (s) => s.address.toLowerCase() === address.toLowerCase() && s.chain === chain
  );
}

export function calcGrowthRate(snapshots: Snapshot[]): {
  holderGrowth: number | null;
  volumeGrowth: number | null;
  liquidityGrowth: number | null;
} {
  if (snapshots.length < 2) return { holderGrowth: null, volumeGrowth: null, liquidityGrowth: null };

  const latest = snapshots[snapshots.length - 1];
  const prev = snapshots[snapshots.length - 2];
  const timeDiffHours = (latest.timestamp - prev.timestamp) / (1000 * 60 * 60);
  if (timeDiffHours < 0.01) return { holderGrowth: null, volumeGrowth: null, liquidityGrowth: null };

  const holderGrowth = prev.holderCount > 0
    ? ((latest.holderCount - prev.holderCount) / prev.holderCount) * 100
    : null;

  const volumeGrowth = prev.volume24h > 0
    ? ((latest.volume24h - prev.volume24h) / prev.volume24h) * 100
    : null;

  const liquidityGrowth = prev.liquidityUsd > 0
    ? ((latest.liquidityUsd - prev.liquidityUsd) / prev.liquidityUsd) * 100
    : null;

  return { holderGrowth, volumeGrowth, liquidityGrowth };
}
