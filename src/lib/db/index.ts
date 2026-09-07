import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

/**
 * Neon serverless Postgres client (HTTP driver — ideal for serverless/edge
 * where a long-lived TCP pool isn't available). Single shared instance.
 */
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  // Surfaced at call time rather than import time so builds without the env
  // (e.g. type-check in CI) don't crash outright.
  console.warn("[db] DATABASE_URL is not set — database calls will fail.");
}

const sql = neon(connectionString || "postgresql://invalid");
export const db = drizzle(sql, { schema });
export { schema };
