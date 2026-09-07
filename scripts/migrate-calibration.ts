/**
 * Idempotent migration: add trending calibration columns to track_records.
 *   npm run migrate:calibration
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
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(process.env.DATABASE_URL || "");
  await sql`ALTER TABLE track_records ADD COLUMN IF NOT EXISTS features text`;
  await sql`ALTER TABLE track_records ADD COLUMN IF NOT EXISTS calibrated_score integer`;
  console.log("[migrate] track_records.features / calibrated_score ensured");
  process.exit(0);
}

main().catch((e) => {
  console.error("[migrate] fatal:", e);
  process.exit(1);
});
