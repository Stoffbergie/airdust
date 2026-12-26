// @effect-diagnostics cryptoRandomUUID:off
import { useMemo, useSyncExternalStore } from "react";

import { parseSaved, readRaw, subscribe, writeRaw } from "./draftStorage.ts";
import { type QuestionWords, rewriteTimes, stripGeneratedWords } from "./meetingAsk.ts";

/** What a question to an organiser was written about. */
interface DraftSubject {
  /** When the meeting was as this was written. After a move the time must be picked again. */
  readonly meetingStartAt: number;
  /** The moment to ask for, which stays the same in another time zone. */
  readonly startAt: number;
  /** The mailbox it goes from, as the person was shown. */
  readonly routeId: string;
  /** The words that were filled in for that time. */
  readonly suggestedText: string;
  readonly words: QuestionWords;
}

/** An unfinished question to the organiser of a meeting. */
export interface MeetingDraft extends DraftSubject {
  readonly text: string;
  /** Stays the same until it is sent, so that it goes out once. */
  readonly sendId: string;
  /** False when the signature is left out. */
  readonly withSignature?: boolean | undefined;
  /** What was named before another time was picked. The text may still say it. */
  readonly earlierWords?: ReadonlyArray<string>;
  /**
   * Times that were asked for earlier. Still wrong in the person's own words if the meeting moved
   * there.
   */
  readonly earlierAskedTimes?: ReadonlyArray<string>;
}

function escapePattern(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasMention(text: string, word: string): boolean {
  const after = /\d$/.test(word) ? "(?!\\p{N})" : "(?![\\p{L}\\p{N}])";
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapePattern(word)}${after}`, "u").test(text);
}

function stripCurrentMeetingTime(text: string, { meetingTime, askedTime }: QuestionWords): string {
  const current = escapePattern(meetingTime);
  const asked = escapePattern(askedTime);
  const pair = new RegExp(
    `(?<!\\p{N})(?:\\bfrom\\s+)?${current}(?:\\s+to|\\s*(?:->|→))\\s+${asked}(?!\\p{N})|\\b(?:instead of|rather than)\\s+${current}(?!\\p{N})`,
    "giu",
  );
  return text.replace(pair, "");
}

/** Puts another time in the words that were filled in, and leaves the person's own words alone. */
function changeText(draft: MeetingDraft, subject: DraftSubject): string {
  const { text, suggestedText, words } = draft;
  if (text.includes(suggestedText)) {
    return text.replace(suggestedText, () => subject.suggestedText);
  }
  return rewriteTimes(text, words, subject.words);
}

function stripContainingWords(text: string, words: QuestionWords, candidate: string): string {
  const containers = Object.values(words)
    .filter((value) => value.length > candidate.length && value.includes(candidate))
    .toSorted((a, b) => b.length - a.length);
  return containers.reduce((rest, value) => rest.replaceAll(value, ""), text);
}

function isStringRecord(value: unknown, keys: ReadonlyArray<string>): boolean {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return keys.every((key) => typeof record[key] === "string");
}

function isMeetingDraft(value: unknown): value is MeetingDraft {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.meetingStartAt === "number" &&
    Number.isFinite(record.meetingStartAt) &&
    typeof record.startAt === "number" &&
    Number.isFinite(record.startAt) &&
    typeof record.routeId === "string" &&
    typeof record.suggestedText === "string" &&
    typeof record.text === "string" &&
    typeof record.sendId === "string" &&
    isStringRecord(record.words, ["askedTime", "meetingTime", "day", "clock"])
  );
}

function readSavedDraft(raw: string): MeetingDraft | undefined {
  const parsed = parseSaved<unknown>(raw, undefined);
  return isMeetingDraft(parsed) ? parsed : undefined;
}

/** Says when the text does not go with the time that was picked again after it was written. */
export function describeOldWords(draft: MeetingDraft): string | undefined {
  const { text, suggestedText, words, earlierWords, earlierAskedTimes } = draft;
  if (earlierWords === undefined) return undefined;
  const ownWords = stripCurrentMeetingTime(stripGeneratedWords(text, suggestedText, words), words);
  const oldAsked = (earlierAskedTimes ?? []).find(
    (time) => time !== words.askedTime && hasMention(ownWords, time),
  );
  if (oldAsked !== undefined) return `Your words still say ${oldAsked}`;
  const current = new Set(Object.values(words));
  const old = earlierWords.find(
    (word) => !current.has(word) && hasMention(stripContainingWords(ownWords, words, word), word),
  );
  if (old !== undefined) return `Your words still say ${old}`;
  return hasMention(text, words.askedTime) ? undefined : `Your words do not say ${words.askedTime}`;
}

/** Keeps the question to an organiser until it is sent or cancelled, whatever else is opened. */
export function useMeetingDraft(inviteId: string) {
  const key = `meeting:${inviteId}`;
  const raw = useSyncExternalStore(subscribe, () => readRaw(key));
  const draft = useMemo(() => readSavedDraft(raw), [raw]);
  const update = (patch: Partial<MeetingDraft>) => {
    if (draft !== undefined) writeRaw(key, JSON.stringify({ ...draft, ...patch }));
  };
  const clearWhen = (isDone: (kept: MeetingDraft) => boolean) => {
    const kept = readSavedDraft(readRaw(key));
    if (kept !== undefined && isDone(kept)) writeRaw(key, "");
  };
  return {
    draft,
    start: (subject: DraftSubject) => {
      const started: MeetingDraft = {
        ...subject,
        text: subject.suggestedText,
        sendId: crypto.randomUUID(),
      };
      writeRaw(key, JSON.stringify(started));
    },
    update,
    /** Asks for another time in the same words, where only the words filled in for it change. */
    pickAgain: (subject: DraftSubject) => {
      if (draft === undefined) return;
      const earlierWords = [...Object.values(draft.words), ...(draft.earlierWords ?? [])];
      const earlierAskedTimes = [draft.words.askedTime, ...(draft.earlierAskedTimes ?? [])];
      update({ ...subject, text: changeText(draft, subject), earlierWords, earlierAskedTimes });
    },
    cancel: (sendId: string) => clearWhen((kept) => kept.sendId === sendId),
    /** Lets go of the question that was sent, and keeps what was changed in it since. */
    clearSent: (sent: MeetingDraft) =>
      clearWhen((kept) => JSON.stringify(kept) === JSON.stringify(sent)),
  };
}
