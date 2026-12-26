import type { CalendarAttendeeView, RelatedItemView, SearchHitView } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { queryRsvpHorizon } from "../store/CalendarHorizonQuery.ts";
import { isOwnAddress } from "../store/MeetingAskQuery.ts";
import { sqlAll } from "../store/queryRows.ts";
import { foldText, matchesEveryTerm } from "../store/searchText.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, str } from "./rpcHelpers.ts";

const MAX_WORDS = 3;
const MIN_WORD_LENGTH = 4;
const MAX_SHOWN = 3;
const RECENT_MS = 30 * 86_400_000;
/** Words that many meetings share, so that they say nothing about this one. */
const COMMON_WORDS = new Set(
  `about alignment call catch chat check daily discussion intro invitation kickoff meeting monthly
   online planning project quick review session standup status sync team teams touch update updates
   weekly with workshop zoom`.split(/\s+/),
);
const INVITE_MAIL_RE =
  /^(?:accepted|cancell?ed|declined|invitation|new time proposed|tentative|updated invitation)\b/i;

interface FoundItem {
  readonly hit: SearchHitView;
  readonly matchCount: number;
}

interface LookContext {
  readonly words: ReadonlyArray<string>;
  readonly people: ReadonlyArray<CalendarAttendeeView>;
  readonly nowMs: number;
  readonly useUtc: boolean;
}

interface ItemRow {
  readonly id: string;
  readonly createdAt: number;
  readonly senderName: string;
  readonly isSelf: number;
  readonly noteTitle: string | null;
  readonly checklistDone: number | null;
  readonly checklistTotal: number | null;
}

/** The words of a title that say what the meeting is about, the longest first. */
function pickTopicWords(title: string, people: ReadonlyArray<CalendarAttendeeView>): Array<string> {
  const names = new Set(foldText(people.map((person) => person.name).join(" ")).split(" "));
  const words = foldText(title)
    .split(" ")
    .filter((word) => word.length >= MIN_WORD_LENGTH && !COMMON_WORDS.has(word) && !names.has(word))
    .map((word) => (word.length > MIN_WORD_LENGTH ? word.replace(/s$/, "") : word));
  return [...new Set(words)].toSorted((a, b) => b.length - a.length).slice(0, MAX_WORDS);
}

/**
 * Searches each word by itself, beside the searches of the window, and counts how many match. Only
 * looks in the account that is on screen, when that is one.
 */
async function searchWords(
  ctx: DaemonRpcContext,
  words: ReadonlyArray<string>,
  shownAccount: string | undefined,
): Promise<Map<string, FoundItem>> {
  const accounts = sqlAll<{ readonly id: string; readonly seq: number }>(
    ctx.store.db,
    `SELECT id, seq FROM accounts
     WHERE enabled = 1 AND (?1 IS NULL OR id = ?1 OR address = ?1) ORDER BY seq ASC`,
    shownAccount ?? null,
  );
  const responses = await Promise.all(
    words.map((word, index) =>
      ctx.searchLane.searchAsync(word, accounts, `meeting-${String(index)}`),
    ),
  );
  const found = new Map<string, FoundItem>();
  for (const { bestMatch, related } of responses) {
    for (const hit of bestMatch === undefined ? related : [bestMatch, ...related]) {
      found.set(hit.id, { hit, matchCount: (found.get(hit.id)?.matchCount ?? 0) + 1 });
    }
  }
  return found;
}

function readItems(ctx: DaemonRpcContext, ids: ReadonlyArray<string>): Array<ItemRow> {
  return sqlAll<ItemRow>(
    ctx.store.db,
    `SELECT i.id, i.created_at AS createdAt, i.sender_name AS senderName,
            (i.flags_mask & 8) != 0 AS isSelf, n.title AS noteTitle,
            n.checklist_done AS checklistDone, n.checklist_total AS checklistTotal
     FROM items i LEFT JOIN notes_index n ON 'item-' || n.id = i.id
     WHERE i.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  );
}

function describeTime(ts: number, { nowMs, useUtc }: LookContext): string {
  const day = formatDayLabel(ts, nowMs, useUtc);
  return day === "Today" ? formatClock(ts, useUtc) : day;
}

function toView(
  hit: SearchHitView,
  shown: Pick<RelatedItemView, "text" | "detail" | "author">,
): RelatedItemView {
  const { id, targetSection, targetId, channelId, threadParentId } = hit;
  return { id, ...shown, targetSection, targetId, channelId, threadParentId };
}

function showNote(hit: SearchHitView, row: ItemRow, look: LookContext) {
  const title = row.noteTitle ?? "";
  const foldedTitle = foldText(title);
  if (!look.words.some((word) => matchesEveryTerm(foldedTitle, [word]))) return undefined;
  const { checklistDone, checklistTotal } = row;
  const detail =
    checklistTotal === null || checklistTotal === 0
      ? describeTime(row.createdAt, look)
      : `${String(checklistDone)} of ${String(checklistTotal)} done`;
  return toView(hit, { text: title, detail });
}

function showMessage(hit: SearchHitView, row: ItemRow, look: LookContext) {
  const { people } = look;
  if (row.isSelf === 1 || row.createdAt < look.nowMs - RECENT_MS) return undefined;
  if (hit.kind === "mail" && INVITE_MAIL_RE.test(hit.title)) return undefined;
  const address = hit.senderEmail?.toLowerCase();
  const person =
    people.find(({ email }) => email !== "" && email.toLowerCase() === address) ??
    people.find(({ name }) => name === row.senderName);
  if (person === undefined) return undefined;
  const { name, initials, tint } = person;
  return toView(hit, {
    text: hit.kind === "mail" ? hit.title : hit.snippet,
    detail: describeTime(row.createdAt, look),
    author: { name, initials, tint, avatarUrl: person.avatarUrl ?? hit.avatarUrl },
  });
}

/**
 * Finds what is worth a look before a meeting: what the people in it wrote lately about its
 * subject, and notes with that subject in their title. Nothing is made up when nothing fits.
 */
export async function findRelated(
  ctx: DaemonRpcContext,
  p: Record<string, unknown>,
): Promise<ReadonlyArray<RelatedItemView>> {
  const { db } = ctx.store;
  const nowMs = ctx.nowMs();
  const useUtc = ctx.mode === "local-fixtures";
  const meeting = queryRsvpHorizon(db, str(p, "inviteId"), nowMs, useUtc);
  if (meeting === undefined) return [];
  const people = meeting.attendees.filter((person) => !isOwnAddress(db, person.email));
  const words = pickTopicWords(meeting.title, people);
  if (words.length === 0) return [];
  const look = { words, people, nowMs, useUtc };
  const found = await searchWords(ctx, words, optStr(p, "account"));
  const shown = readItems(ctx, [...found.keys()]).flatMap((row) => {
    const item = found.get(row.id);
    if (item === undefined) return [];
    const view =
      row.noteTitle === null ? showMessage(item.hit, row, look) : showNote(item.hit, row, look);
    return view === undefined ? [] : [{ view, row, matchCount: item.matchCount }];
  });
  return shown
    .toSorted((a, b) => b.matchCount - a.matchCount || b.row.createdAt - a.row.createdAt)
    .slice(0, MAX_SHOWN)
    .toSorted((a, b) => Number(a.view.author === undefined) - Number(b.view.author === undefined))
    .map(({ view }) => view);
}
