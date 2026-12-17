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

/** Computes a combined relevance + recency score so real FTS hits always outrank fuzzy fallbacks. */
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
    0.1 +
    1 / (60 + args.rankIndex) +
    (args.bm25 !== undefined ? Math.min(0.04, Math.abs(args.bm25) * 0.005) : 0);
  const titleMatch = args.title.toLowerCase().includes(args.queryLower) ? 0.05 : 0;
  const senderMatch = args.sender.toLowerCase().includes(args.queryLower) ? 0.03 : 0;
  return base + recencyBoost + titleMatch + senderMatch;
}

function countSharedChars(q: string, text: string): number {
  let shared = 0;
  const uniq = new Set(q);
  for (const ch of uniq) {
    if (text.includes(ch)) shared += 1;
  }
  return shared / Math.max(1, uniq.size);
}

function countMatchedBigrams(q: string, text: string): number {
  let matched = 0;
  for (let i = 0; i < q.length - 1; i += 1) {
    if (text.includes(q.slice(i, i + 2))) matched += 1;
  }
  return matched;
}

function countSubseqChars(q: string, text: string): number {
  let qi = 0;
  for (let i = 0; i < text.length && qi < q.length; i += 1) {
    if (text[i] === q[qi]) qi += 1;
  }
  return qi;
}

/**
 * Scores a fuzzy/subsequence candidate strictly below real FTS hits (`< 0.06`), rejecting unrelated
 * text.
 */
export function scoreFuzzyCandidate(args: {
  readonly queryLower: string;
  readonly haystack: string;
  readonly createdAt: number;
  readonly nowMs: number;
  readonly requireStrongMatch: boolean;
}): number | null {
  const q = args.queryLower;
  const text = args.haystack.toLowerCase();
  const ageDays = Math.max(0, (args.nowMs - args.createdAt) / 86_400_000);
  const recency = 0.004 / (1 + ageDays / 10);
  if (q.length === 0) return null;
  if (text.includes(q)) return 0.045 + recency;
  if (q.length === 1) return null;
  const qi = countSubseqChars(q, text);
  if (qi === q.length) return 0.032 + recency;
  if (args.requireStrongMatch) return null;
  const charOverlap = countSharedChars(q, text);
  const matchedBigrams = countMatchedBigrams(q, text);
  const subseqRatio = qi / q.length;
  const bigramRatio = matchedBigrams / (q.length - 1);
  const passesBigram = matchedBigrams >= 1 && charOverlap >= 0.5;
  const passesSubseq = subseqRatio >= 0.6 && charOverlap >= 0.6;
  if (!passesBigram && !passesSubseq) return null;
  return Math.min(0.044, bigramRatio * 0.022 + subseqRatio * 0.012 + charOverlap * 0.01) + recency;
}
