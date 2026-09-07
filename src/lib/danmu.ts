import { db } from "./db";
import { comments, danmuPool, kvMeta } from "./db/schema";
import { desc, eq, gt } from "drizzle-orm";

export interface DanmuItem {
  id: number;
  address: string | null;
  symbol: string | null;
  text: string;
  sentiment: "positive" | "neutral";
  seed: boolean;
  createdAt: number;
}

const LAST_RUN_KEY = "danmu-last-run";
const REFRESH_INTERVAL = 3600_000; // 1 hour
const POOL_SIZE = 50;

// Built-in seed danmu shown before real comments exist. Marked seed:true.
const SEED_DANMU: Array<{ text: string; symbol: string }> = [
  { text: "AI 解读比我自己看 K 线靠谱多了，先查再冲", symbol: "SOL" },
  { text: "这个七维评分挺实用，合约风险一眼就看出来", symbol: "PEPE" },
  { text: "上次靠这个躲过一个貔貅盘，红灯预警很准", symbol: "BONK" },
  { text: "股票代币的锚定分析做得细，休市漂移都标出来了", symbol: "AAPLx" },
  { text: "终于有个工具能把链上数据讲成人话了", symbol: "WIF" },
  { text: "战绩榜敢公开，这点就比很多喊单群强", symbol: "DOGE" },
  { text: "临近财报的提示救了我，差点重仓进去", symbol: "TSLA" },
  { text: "搜索直接出 AI 报告，效率拉满", symbol: "SHIB" },
];

async function getLastRun(): Promise<number> {
  const rows = await db.select().from(kvMeta).where(eq(kvMeta.key, LAST_RUN_KEY)).limit(1);
  return rows.length > 0 ? parseInt(rows[0].value, 10) || 0 : 0;
}

async function setLastRun(ts: number): Promise<void> {
  await db
    .insert(kvMeta)
    .values({ key: LAST_RUN_KEY, value: String(ts) })
    .onConflictDoUpdate({ target: kvMeta.key, set: { value: String(ts) } });
}

/**
 * AI sentiment filter: keep only positive/neutral comments, drop negative /
 * spam / abusive. Returns a map of index -> sentiment for kept items.
 * Falls back to a keyword heuristic when no LLM key is configured.
 */
async function filterSentiment(
  texts: string[]
): Promise<Array<"positive" | "neutral" | "drop">> {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.LLM_BASE_URL || "https://api.openai.com/v1";
  const model = process.env.LLM_INTERPRET_MODEL || "deepseek-v4-pro";

  if (!apiKey || apiKey === "sk-your-key-here") {
    return texts.map(keywordSentiment);
  }

  const sys = `你是评论审核员。对每条评论判断情绪，只输出 JSON 数组，每项为 "positive"|"neutral"|"drop"。
规则：正面评价→positive；客观中性→neutral；负面攻击/辱骂/垃圾广告/明显负面→drop。
只输出与输入等长的 JSON 数组，不要输出任何其他文字。`;
  const user = JSON.stringify(texts);

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: sys },
          { role: "user", content: user },
        ],
        stream: false,
        max_tokens: 500,
        temperature: 0.2,
      }),
    });
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || "[]";
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed) && parsed.length === texts.length) {
      return parsed.map((v) => (v === "positive" || v === "neutral" ? v : "drop"));
    }
  } catch {
    /* fall through to heuristic */
  }
  return texts.map(keywordSentiment);
}

const NEGATIVE_WORDS = ["垃圾", "骗", "傻", "滚", "sb", "cnm", "死", "废物", "割韭菜", "跑路", "骗子", "广告", "加群", "加v", "私聊"];
const POSITIVE_WORDS = ["准", "靠谱", "好用", "实用", "救", "厉害", "强", "赞", "牛", "感谢", "有用"];

function keywordSentiment(text: string): "positive" | "neutral" | "drop" {
  const t = text.toLowerCase();
  if (NEGATIVE_WORDS.some((w) => t.includes(w))) return "drop";
  if (POSITIVE_WORDS.some((w) => t.includes(w))) return "positive";
  return "neutral";
}

const SEED_LOCK_KEY = "danmu-seeded";

async function seedIfEmpty(): Promise<void> {
  const existing = await db.select({ id: danmuPool.id }).from(danmuPool).limit(1);
  if (existing.length > 0) return;
  // Race-safe lock: only the first inserter of this key proceeds to seed
  const lock = await db
    .insert(kvMeta)
    .values({ key: SEED_LOCK_KEY, value: "1" })
    .onConflictDoNothing({ target: kvMeta.key })
    .returning();
  if (lock.length === 0) return;
  const now = Date.now();
  await db.insert(danmuPool).values(
    SEED_DANMU.map((s, i) => ({
      commentId: null,
      address: null,
      symbol: s.symbol,
      text: s.text,
      sentiment: "positive" as const,
      seed: true,
      createdAt: now - i * 1000,
    }))
  );
}

/**
 * Lazily refresh the danmu pool: if more than 1h since last run, pull the
 * latest real comments, AI-filter them, and replace non-seed pool entries.
 */
export async function maybeRefreshDanmu(): Promise<void> {
  const now = Date.now();
  const last = await getLastRun();
  if (now - last < REFRESH_INTERVAL) return;
  await setLastRun(now); // set first to avoid concurrent double-run

  // Pull recent comments created since the last run (cap 100)
  const recent = await db
    .select()
    .from(comments)
    .where(gt(comments.createdAt, last))
    .orderBy(desc(comments.createdAt))
    .limit(100);

  if (recent.length === 0) return;

  const sentiments = await filterSentiment(recent.map((c) => c.text));
  const kept = recent
    .map((c, i) => ({ c, s: sentiments[i] }))
    .filter((x) => x.s !== "drop");

  if (kept.length > 0) {
    await db.insert(danmuPool).values(
      kept.map((x) => ({
        commentId: x.c.id,
        address: x.c.address,
        symbol: x.c.symbol,
        text: x.c.text,
        sentiment: x.s as "positive" | "neutral",
        seed: false,
        createdAt: x.c.createdAt,
      }))
    );
  }

  // Trim pool to latest POOL_SIZE (delete older overflow)
  const all = await db
    .select({ id: danmuPool.id })
    .from(danmuPool)
    .orderBy(desc(danmuPool.createdAt));
  if (all.length > POOL_SIZE) {
    const toDelete = all.slice(POOL_SIZE).map((r) => r.id);
    for (const id of toDelete) {
      await db.delete(danmuPool).where(eq(danmuPool.id, id));
    }
  }
}

export async function getDanmu(): Promise<DanmuItem[]> {
  await seedIfEmpty();
  const rows = await db
    .select()
    .from(danmuPool)
    .orderBy(desc(danmuPool.createdAt))
    .limit(POOL_SIZE);
  return rows.map((r) => ({
    id: r.id,
    address: r.address,
    symbol: r.symbol,
    text: r.text,
    sentiment: r.sentiment as "positive" | "neutral",
    seed: r.seed,
    createdAt: r.createdAt,
  }));
}
