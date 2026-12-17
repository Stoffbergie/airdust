// @effect-diagnostics globalDate:off
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Formats a timestamp into a human-friendly local recency label (`HH:MM`, `Yesterday HH:MM`, `18
 * Nov`).
 */
export function formatSearchRecencyTime(ts: number, nowMs = Date.now()): string {
  const date = new Date(ts);
  const now = new Date(nowMs);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return `${hh}:${mm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return `Yesterday ${hh}:${mm}`;
  const day = String(date.getDate());
  const month = MONTHS[date.getMonth()] ?? "";
  if (date.getFullYear() === now.getFullYear()) return `${day} ${month}`;
  return `${day} ${month} ${String(date.getFullYear())}`;
}

/** Computes a combined relevance + recency score so recent relevant hits outrank stale weak matches. */
export function scoreSearchHit(args: {
  readonly rankIndex: number;
  readonly bm25?: number | undefined;
  readonly createdAt: number;
  readonly nowMs: number;
  readonly queryLower: string;
  readonly title: string;
  readonly sender: string;
}): number {
  const ageDays = Math.max(0, (args.nowMs - args.createdAt) / 86_400_000);
  const recencyBoost = 0.06 / (1 + ageDays / 5);
  const base =
    1 / (60 + args.rankIndex) +
    (args.bm25 !== undefined ? Math.min(0.04, Math.abs(args.bm25) * 0.005) : 0);
  const titleMatch = args.title.toLowerCase().includes(args.queryLower) ? 0.05 : 0;
  const senderMatch = args.sender.toLowerCase().includes(args.queryLower) ? 0.03 : 0;
  return base + recencyBoost + titleMatch + senderMatch;
}

/** Scores a fuzzy/subsequence candidate when exact FTS5 returns few or zero matches. */
export function scoreFuzzyCandidate(args: {
  readonly queryLower: string;
  readonly haystack: string;
  readonly createdAt: number;
  readonly nowMs: number;
}): number {
  const q = args.queryLower;
  const text = args.haystack.toLowerCase();
  const ageDays = Math.max(0, (args.nowMs - args.createdAt) / 86_400_000);
  const recency = 0.012 / (1 + ageDays / 10);
  if (q.length === 0) return recency;
  if (text.includes(q)) return 0.045 + recency;
  let qi = 0;
  for (let i = 0; i < text.length && qi < q.length; i += 1) {
    if (text[i] === q[qi]) qi += 1;
  }
  const subseq = qi / q.length;
  let sharedChars = 0;
  for (const ch of new Set(q)) {
    if (text.includes(ch)) sharedChars += 1;
  }
  const charOverlap = sharedChars / Math.max(1, new Set(q).size);
  return subseq * 0.02 + charOverlap * 0.01 + recency;
}
