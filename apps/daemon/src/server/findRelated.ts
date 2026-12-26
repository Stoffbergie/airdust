import type { CalendarAttendeeView, RelatedItemView } from "@airdust/contracts";

import { queryRsvpHorizon } from "../store/CalendarHorizonQuery.ts";
import { isOwnAddress } from "../store/MeetingAskQuery.ts";
import { foldText } from "../store/searchText.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

const MAX_WORDS = 3;
const MIN_WORD_LENGTH = 4;
const YEAR_RE = /^20\d\d$/;
/** Words that many meetings share, so that they say nothing about this one. */
const COMMON_WORDS = new Set(
  `about alignment call catch chat check daily discussion intro invitation kickoff meeting monthly
   online planning project quick review session standup status sync team teams touch update updates
   weekly with workshop zoom monday tuesday wednesday thursday friday saturday sunday january
   february march april june july august september october november december`.split(/\s+/),
);

/** The words of a title that say what the meeting is about, the longest first. */
function pickTopicWords(title: string, people: ReadonlyArray<CalendarAttendeeView>): Array<string> {
  const names = new Set(foldText(people.map((person) => person.name).join(" ")).split(" "));
  const words = foldText(title)
    .split(" ")
    .filter((word) => word.length >= MIN_WORD_LENGTH && !COMMON_WORDS.has(word) && !names.has(word))
    .map((word) => (word.length > MIN_WORD_LENGTH ? word.replace(/s$/, "") : word))
    .filter((word) => !COMMON_WORDS.has(word) && !YEAR_RE.test(word));
  return [...new Set(words)].toSorted((a, b) => b.length - a.length).slice(0, MAX_WORDS);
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
  const words = pickTopicWords(meeting.title, meeting.attendees);
  if (words.length === 0) return [];
  const people = meeting.attendees.filter(
    ({ role, email }) => role !== "You" && !isOwnAddress(db, email),
  );
  return ctx.searchLane.findRelatedAsync({ words, people, nowMs, useUtc });
}
