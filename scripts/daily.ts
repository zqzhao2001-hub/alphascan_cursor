/**
 * Daily job CLI entry. Run manually or via cron:
 *   npm run daily                 # default 15 trending + 30 new
 *   npm run daily -- --trending 10 --new 20
 *
 * On a server cron (after deploy):
 *   0 8 * * *  cd /app && npm run daily >> /var/log/alphascan-daily.log 2>&1
 *
 * Loads .env.local so DATABASE_URL and all API keys are available outside Next.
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
      /* file may not exist */
    }
  }
}

function parseArgs(): { trendingLimit: number; newLimit: number } {
  const args = process.argv.slice(2);
  let trendingLimit = 15;
  let newLimit = 30;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--trending" && args[i + 1]) trendingLimit = parseInt(args[++i], 10);
    if (args[i] === "--new" && args[i + 1]) newLimit = parseInt(args[++i], 10);
  }
  return { trendingLimit, newLimit };
}

async function main() {
  loadEnv();
  const { runDailyJob } = await import("../src/lib/daily-job");
  const { trendingLimit, newLimit } = parseArgs();
  const result = await runDailyJob({
    trendingLimit,
    newLimit,
    onLog: (m) => console.log(m),
  });
  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

main().catch((e) => {
  console.error("[daily] fatal:", e);
  process.exit(1);
});
