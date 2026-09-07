import { NextRequest, NextResponse } from "next/server";
import { analyzeToken, archiveReport, runPendingChecks } from "@/lib/data-fetcher";
import { getCurrentUser } from "@/lib/auth";
import { recordUserTokenQuery } from "@/lib/token-catalog";
import { addRecord } from "@/lib/track-record";
import { createCheckpoints } from "@/lib/checkpoints";
import { buildHorizonPredictions } from "@/lib/build-horizon-preds";
import type { DexScreenerPair } from "@/lib/types";

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address");
  const chain = req.nextUrl.searchParams.get("chain") || "solana";

  if (!address) {
    return NextResponse.json({ error: "address is required" }, { status: 400 });
  }

  try {
    const user = await getCurrentUser();
    const report = await analyzeToken(address, chain);
    archiveReport(report);

    const priceStr = (report.rawData?.dexscreener as { priceUsd?: string })?.priceUsd;
    const price = parseFloat(priceStr || "0");
    const pair = (report.rawData?.dexscreener || null) as DexScreenerPair | null;

    const preds = buildHorizonPredictions({
      structureScore: report.overallScore,
      pair,
    });

    // Persist as "manual" for the same multi-horizon backtest template.
    if (price > 0) {
      const rec = await addRecord({
        address: report.address,
        chain: report.chain,
        symbol: report.symbol,
        name: report.name,
        analyzedAt: report.timestamp || Date.now(),
        priceAtAnalysis: price,
        overallScore: report.overallScore,
        overallVerdict: report.overallVerdict,
        vetoed: report.veto.vetoed,
        category: "manual",
        source: "user",
        features: JSON.stringify({
          schemaVersion: 2,
          horizonPredictions: preds,
          overallScore: report.overallScore,
        }),
        calibratedScore: report.overallScore,
      });
      await createCheckpoints(rec.id, "manual", rec.analyzedAt, preds);
    }

    recordUserTokenQuery({
      userId: user?.id ?? null,
      venue: "dex",
      chain: report.chain,
      address: report.address,
      symbol: report.symbol,
      name: report.name,
      price: price > 0 ? price : null,
      score: report.overallScore,
      verdict: report.overallVerdict,
      vetoed: report.veto.vetoed,
      analyzedAt: report.timestamp,
    }).catch(() => {});

    runPendingChecks().catch(() => {});

    return NextResponse.json({ ...report, horizonPredictions: preds });
  } catch (e) {
    return NextResponse.json({ error: "Analysis failed", detail: String(e) }, { status: 500 });
  }
}
