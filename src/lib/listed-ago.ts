const DAY_MS = 86_400_000;

/** Best-effort listing time for relative age display. */
export function resolveListedAtMs(input: {
  listedAt?: number | null;
  analyzedAt?: number;
  ageTier?: string | null;
}): number | null {
  if (input.listedAt != null && input.listedAt > 0) return input.listedAt;
  if (!input.analyzedAt || !input.ageTier) return null;
  // Legacy rows: estimate from tier at scan time (midpoint of bucket).
  const offset =
    input.ageTier === "d1" ? 12 * 3_600_000 : input.ageTier === "d3" ? 2 * DAY_MS : input.ageTier === "d7" ? 4 * DAY_MS : 0;
  if (!offset) return null;
  return input.analyzedAt - offset;
}

/** Format age from a past timestamp (ms) as 中文相对时间. */
export function formatListedAgo(listedAtMs: number, nowMs = Date.now()): string {
  const diff = Math.max(0, nowMs - listedAtMs);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "刚刚上线";
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day} 天前`;
  const month = Math.floor(day / 30);
  return `${month} 个月前`;
}

export function listedAgoLabel(
  input: { listedAt?: number | null; analyzedAt?: number; ageTier?: string | null },
  nowMs = Date.now()
): string | null {
  const ms = resolveListedAtMs(input);
  if (ms == null) return null;
  return formatListedAgo(ms, nowMs);
}
