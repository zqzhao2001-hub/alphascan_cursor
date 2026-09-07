import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import path from "path";

export interface StorageAdapter {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
}

// --- Local JSON file storage (default for dev / self-hosted) ---
class JsonFileStorage implements StorageAdapter {
  private dir: string;

  constructor() {
    this.dir = path.join(process.cwd(), "data");
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
  }

  private filePath(key: string): string {
    const safe = key.replace(/[^a-zA-Z0-9_-]/g, "_");
    return path.join(this.dir, `${safe}.json`);
  }

  async get<T>(key: string): Promise<T | null> {
    const fp = this.filePath(key);
    if (!existsSync(fp)) return null;
    try {
      return JSON.parse(readFileSync(fp, "utf-8")) as T;
    } catch {
      return null;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    const fp = this.filePath(key);
    writeFileSync(fp, JSON.stringify(value), "utf-8");
  }
}

// --- Vercel KV storage (for serverless deployment) ---
class VercelKVStorage implements StorageAdapter {
  private baseUrl: string;
  private token: string;

  constructor() {
    this.baseUrl = process.env.KV_REST_API_URL || "";
    this.token = process.env.KV_REST_API_TOKEN || "";
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const res = await fetch(`${this.baseUrl}/get/${key}`, {
        headers: { Authorization: `Bearer ${this.token}` },
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.result === null) return null;
      return JSON.parse(data.result) as T;
    } catch {
      return null;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/set/${key}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ value: JSON.stringify(value) }),
      });
    } catch {
      // silently fail on KV write errors
    }
  }
}

function createStorage(): StorageAdapter {
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    return new VercelKVStorage();
  }
  return new JsonFileStorage();
}

export const storage: StorageAdapter = createStorage();
