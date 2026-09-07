import { defineConfig } from "drizzle-kit";
import { readFileSync } from "fs";

// Load DATABASE_URL from .env.local (Next.js convention) for drizzle-kit CLI
function loadEnv() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const env = readFileSync(".env.local", "utf-8");
    const line = env.split("\n").find((l) => l.startsWith("DATABASE_URL="));
    if (line) return line.slice("DATABASE_URL=".length).trim();
  } catch {
    /* ignore */
  }
  return "";
}

export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: loadEnv(),
  },
});
