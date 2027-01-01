import type { CalendarAttendeeView, RelatedItemView } from "@airdust/contracts";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { optStr, str } from "../../server/rpcHelpers.ts";
import { sqlGet } from "../../store/queryRows.ts";
import { foldText, type SearchTerm } from "../search/searchText.ts";
import { queryRsvpHorizon } from "./store/CalendarHorizonQuery.ts";
import { isOwnAddress } from "./store/MeetingAskQuery.ts";

const MAX_WORDS = 3;
const MIN_WORD_LENGTH = 4;
const YEAR_RE = /^20\d\d$/;
const CLOCK_TIME_RE = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi;
const UNSPACED_RUN_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u30fc]{2,}/gu;
const HAS_UNSPACED_CHAR_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const ACRONYM_RE = /\b(?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,3}\b/g;
/** Words that many meetings share, so that they say nothing about this one. */
const COMMON_WORDS = new Set(
  `about alignment call catch chat check daily discussion intro invitation kickoff meeting monthly
   online planning project quick review session standup status sync team teams touch update updates
   weekly with workshop zoom monday tuesday wednesday thursday friday saturday sunday january
   february march april june july august september october november december`.split(/\s+/),
);
const SHORT_STOP_WORDS = new Set(
  `may mon tue wed thu fri sat sun jan feb mar apr jun jul aug sep oct nov dec
   utc gmt re fw fwd fyi tbd tba new all the and for not day one two off out via vs
   on in at to by of or as is no up am`.split(/\s+/),
);

function listScriptPhrases(title: string, names: ReadonlySet<string>): Array<SearchTerm> {
  const phrases: Array<SearchTerm> = [];
  for (const [run] of title.matchAll(UNSPACED_RUN_RE)) {
    if (!HAS_UNSPACED_CHAR_RE.test(run)) continue;
    const folded = foldText(run);
    if (folded !== "" && !names.has(folded)) phrases.push({ text: folded, isPhrase: true });
  }
  for (const [acronym] of title.matchAll(ACRONYM_RE)) {
    const folded = acronym.toLowerCase();
    const isStopped = COMMON_WORDS.has(folded) || SHORT_STOP_WORDS.has(folded) || names.has(folded);
    if (!isStopped) phrases.push({ text: folded, isPhrase: true });
  }
  return phrases;
}

/** The words of a title that say what the meeting is about, the longest first. */
function pickTopicWords(
  title: string,
  people: ReadonlyArray<CalendarAttendeeView>,
): Array<SearchTerm> {
  const cleanedTitle = title.replace(CLOCK_TIME_RE, " ");
  const attendeeText = people.map((person) => person.name).join(" ");
  const names = new Set([
    ...foldText(attendeeText).split(" "),
    ...Array.from(attendeeText.matchAll(UNSPACED_RUN_RE), ([run]) => foldText(run)),
  ]);
  const regular = foldText(cleanedTitle)
    .split(" ")
    .filter((word) => word.length >= MIN_WORD_LENGTH && !COMMON_WORDS.has(word) && !names.has(word))
    .map((word) => (word.length > MIN_WORD_LENGTH ? word.replace(/s$/, "") : word))
    .filter((word) => !COMMON_WORDS.has(word) && !YEAR_RE.test(word))
    .map((text): SearchTerm => ({ text, isPhrase: false }));
  const seen = new Set<string>();
  const unique = [...listScriptPhrases(cleanedTitle, names), ...regular].filter((term) => {
    if (seen.has(term.text)) return false;
    seen.add(term.text);
    return true;
  });
  return unique.toSorted((a, b) => b.text.length - a.text.length).slice(0, MAX_WORDS);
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
  if (meeting === undefined || nowMs >= meeting.endAt) return [];
  const state = sqlGet<{ readonly is_cancelled: number }>(
    db,
    `SELECT is_cancelled FROM calendar_events WHERE id = ?`,
    meeting.eventId,
  );
  if (state?.is_cancelled === 1) return [];
  const words = pickTopicWords(meeting.title, meeting.attendees);
  if (words.length === 0) return [];
  const people = meeting.attendees.filter(
    ({ role, email, responseStatus }) =>
      role !== "You" && responseStatus !== "declined" && !isOwnAddress(db, email),
  );
  return ctx.searchLane.findRelatedAsync({ words, people, nowMs, useUtc }, optStr(p, "clientKey"));
}
