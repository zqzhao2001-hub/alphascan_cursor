/**
 * Refit the trending calibration model from labeled history and persist it.
 *   npm run train:calibration
 *
 * Needs track_records rows that (a) have a stored `features` snapshot and
 * (b) have a verified 24h checkpoint. Older rows predate feature capture and
 * are skipped; the model stays on the measured priors until enough accumulate.
 */
import { readFileSync } from "fs";
import { resolve } from "path";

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

async function main() {
  loadEnv();
  const { retrainCalibration } = await import("../src/lib/trending-calibration");
  const res = await retrainCalibration();
  console.log("=== train:calibration ===");
  console.log(JSON.stringify(res, null, 2));
  process.exit(0);
}

main().catch((e) => {
  console.error("[train] fatal:", e);
  process.exit(1);
});
