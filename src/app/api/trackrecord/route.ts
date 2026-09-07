import { NextRequest, NextResponse } from "next/server";
import {
  getPendingChecks,
  updateRecord,
  evaluatePrediction,
  calcStats,
  calcNewListingStats,
  getRecentRecords,
  getRecordsByRange,
} from "@/lib/track-record";
import { fetchCoinGeckoPrice } from "@/lib/coingecko";
import { fetchDexScreenerPrice } from "@/lib/data-fetcher";
import { verifyDueCheckpoints, calcCheckpointStats, getCheckpointsForRecords } from "@/lib/checkpoints";

async function withCheckpoints(records: Awaited<ReturnType<typeof getRecentRecords>>) {
  const series = await getCheckpointsForRecords(records.map((r) => r.id));
  return records.map((r) => ({ ...r, checkpoints: series[r.id] ?? [] }));
}

function chainToNetwork(chain: string): string {
  switch (chain) {
    case "solana":
      return "solana";
    case "bsc":
      return "bsc";
    case "base":
      return "base";
    case "arbitrum":
      return "arbitrum-one";
    case "polygon":
      return "polygon-pos";
    default:
      return "eth";
  }
}

async function loadRecords(req: NextRequest) {
  const fromParam = req.nextUrl.searchParams.get("from");
  const toParam = req.nextUrl.searchParams.get("to");
  const from = fromParam ? Number(fromParam) : NaN;
  const to = toParam ? Number(toParam) : NaN;
  if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
    return getRecordsByRange(from, to, 200);
  }
  return getRecentRecords(50);
}

export async function GET(req: NextRequest) {
  await verifyDueCheckpoints(40).catch(() => {});

  const pending = await getPendingChecks();

  if (pending.length === 0) {
    const [stats, trendingStats, newListingStats, trendingCp, newCp, manualCp, records] = await Promise.all([
      calcStats(),
      calcStats("trending"),
      calcNewListingStats(),
      calcCheckpointStats("trending"),
      calcCheckpointStats("newlisting"),
      calcCheckpointStats("manual"),
      loadRecords(req),
    ]);
    return NextResponse.json({
      message: "无待回查记录",
      stats,
      trendingStats,
      newListingStats,
      checkpoints: { trending: trendingCp, newlisting: newCp, manual: manualCp },
      recentRecords: await withCheckpoints(records),
    });
  }

  const results: Array<{ id: string; symbol: string; outcome: string; pricePct: number }> = [];

  for (const record of pending.slice(0, 10)) {
    const network = chainToNetwork(record.chain);
    let currentPrice = await fetchCoinGeckoPrice(record.address, network);

    if (!currentPrice || currentPrice <= 0) {
      currentPrice = await fetchDexScreenerPrice(record.address);
    }

    if (!currentPrice || currentPrice <= 0) {
      const daysSince = (Date.now() - record.analyzedAt) / (1000 * 60 * 60 * 24);
      if (daysSince >= 7) {
        const evaluation = {
          checkedAt: Date.now(),
          priceAtCheck: 0,
          priceChangePct: -100,
          outcome: "rugged" as const,
          prediction_correct: record.overallVerdict === "red" || record.vetoed,
        };
        await updateRecord(record.id, evaluation);
        results.push({ id: record.id, symbol: record.symbol, outcome: "rugged", pricePct: -100 });
      }
      continue;
    }

    const evaluation = evaluatePrediction(record, currentPrice);
    await updateRecord(record.id, evaluation);
    results.push({
      id: record.id,
      symbol: record.symbol,
      outcome: evaluation.outcome || "unknown",
      pricePct: evaluation.priceChangePct || 0,
    });
  }

  const [stats, trendingStats, newListingStats, trendingCp, newCp, manualCp, records] = await Promise.all([
    calcStats(),
    calcStats("trending"),
    calcNewListingStats(),
    calcCheckpointStats("trending"),
    calcCheckpointStats("newlisting"),
    calcCheckpointStats("manual"),
    loadRecords(req),
  ]);
  return NextResponse.json({
    message: `回查完成 ${results.length}/${pending.length} 条记录`,
    results,
    stats,
    trendingStats,
    newListingStats,
    checkpoints: { trending: trendingCp, newlisting: newCp, manual: manualCp },
    recentRecords: await withCheckpoints(records),
  });
}
