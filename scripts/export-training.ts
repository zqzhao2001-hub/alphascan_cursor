/**
 * Export labeled training rows: feature snapshot + per-horizon price labels.
 *
 *   npm run export:training
 *   npm run export:training -- --out ./data/training.jsonl --category trending
 *   npm run export:training -- --format csv --out ./data/training.csv
 *
 * Only rows with a stored `features` JSON are exported. Horizon labels come from
 * verified checkpoints (priceChangePct / correct / outcome).
 */
import { mkdirSync, writeFileSync, readFileSync } from "fs";
import { dirname, resolve } from "path";

function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    try {
      const txt = readFileSync(resolve(process.cwd(), file), "utf-8");
      for (const line of txt.split("\n")) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
      }
    } catch {
      /* ignore */
    }
  }
}

function parseArgs() {
  const args = process.argv.slice(2);
  let out = `./data/training-${new Date().toISOString().slice(0, 10)}.jsonl`;
  let format: "jsonl" | "csv" = "jsonl";
  let category: "all" | "trending" | "newlisting" = "all";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out" && args[i + 1]) out = args[++i];
    if (args[i] === "--format" && args[i + 1]) format = args[++i] as "jsonl" | "csv";
    if (args[i] === "--category" && args[i + 1]) {
      category = args[++i] as "all" | "trending" | "newlisting";
    }
  }
  return { out: resolve(process.cwd(), out), format, category };
}

function csvEscape(v: unknown): string {
  if (v == null) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

async function main() {
  loadEnv();
  const { out, format, category } = parseArgs();
  const { db } = await import("../src/lib/db");
  const { trackRecords, trackCheckpoints } = await import("../src/lib/db/schema");
  const { and, eq, isNotNull } = await import("drizzle-orm");

  const recs =
    category === "all"
      ? await db.select().from(trackRecords).where(isNotNull(trackRecords.features))
      : await db
          .select()
          .from(trackRecords)
          .where(and(eq(trackRecords.category, category), isNotNull(trackRecords.features)));

  const cps = await db.select().from(trackCheckpoints);
  const byRecord = new Map<
    string,
    Array<{
      horizon: string;
      priceChangePct: number | null;
      correct: boolean | null;
      outcome: string | null;
      checkedAt: number | null;
    }>
  >();
  for (const c of cps) {
    const list = byRecord.get(c.recordId) || [];
    list.push({
      horizon: c.horizon,
      priceChangePct: c.priceChangePct,
      correct: c.correct,
      outcome: c.outcome,
      checkedAt: c.checkedAt,
    });
    byRecord.set(c.recordId, list);
  }

  const rows = recs.map((r) => {
    let features: unknown = null;
    try {
      features = r.features ? JSON.parse(r.features) : null;
    } catch {
      features = null;
    }
    const labels: Record<string, unknown> = {};
    for (const c of byRecord.get(r.id) || []) {
      labels[`label_${c.horizon}_pct`] = c.priceChangePct;
      labels[`label_${c.horizon}_correct`] = c.correct;
      labels[`label_${c.horizon}_outcome`] = c.outcome;
      labels[`label_${c.horizon}_checked`] = c.checkedAt != null;
    }
    return {
      id: r.id,
      category: r.category,
      chain: r.chain,
      address: r.address,
      symbol: r.symbol,
      analyzedAt: r.analyzedAt,
      priceAtAnalysis: r.priceAtAnalysis,
      overallScore: r.overallScore,
      overallVerdict: r.overallVerdict,
      calibratedScore: r.calibratedScore,
      riskVerdict: r.riskVerdict,
      ageTier: r.ageTier,
      source: r.source,
      features,
      ...labels,
      // Final 7d track-record fields when present
      finalPriceChangePct: r.priceChangePct,
      finalOutcome: r.outcome,
      finalPredictionCorrect: r.predictionCorrect,
    };
  });

  mkdirSync(dirname(out), { recursive: true });
  if (format === "csv") {
    const keys = Array.from(
      rows.reduce((set, row) => {
        Object.keys(row).forEach((k) => set.add(k));
        return set;
      }, new Set<string>())
    );
    // Flatten features.* into columns for CSV convenience
    const featureKeys = new Set<string>();
    for (const row of rows) {
      const f = row.features as Record<string, unknown> | null;
      if (f && typeof f === "object") {
        for (const [k, v] of Object.entries(f)) {
          if (v != null && typeof v !== "object") featureKeys.add(k);
        }
      }
    }
    const header = [...keys.filter((k) => k !== "features"), ...[...featureKeys].map((k) => `f_${k}`)];
    const lines = [header.join(",")];
    for (const row of rows) {
      const f = (row.features as Record<string, unknown>) || {};
      const vals = header.map((h) => {
        if (h.startsWith("f_")) return csvEscape(f[h.slice(2)]);
        return csvEscape((row as Record<string, unknown>)[h]);
      });
      lines.push(vals.join(","));
    }
    writeFileSync(out, lines.join("\n"), "utf-8");
  } else {
    writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf-8");
  }

  const withAnyLabel = rows.filter((r) =>
    Object.keys(r).some((k) => k.startsWith("label_") && k.endsWith("_pct") && (r as Record<string, unknown>)[k] != null)
  ).length;
  console.log(`=== export:training ===`);
  console.log(`rows=${rows.length} labeledHorizons=${withAnyLabel} category=${category}`);
  console.log(`wrote ${out}`);
  process.exit(0);
}

main().catch((e) => {
  console.error("[export] fatal:", e);
  process.exit(1);
});
