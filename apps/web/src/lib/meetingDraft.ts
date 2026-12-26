// @effect-diagnostics cryptoRandomUUID:off
import { useMemo, useSyncExternalStore } from "react";

import { parseSaved, readRaw, subscribe, writeRaw } from "./draftStorage.ts";

/** What a question to an organiser was written about. */
interface DraftSubject {
  /** When the meeting was as this was written. After a move the time must be picked again. */
  readonly meetingStartAt: number;
  /** The hour of the day to ask for. */
  readonly hour: number;
  /** The mailbox it goes from, as the person was shown. */
  readonly routeId: string;
  /** The words that were filled in for that time. */
  readonly suggestedText: string;
}

/** An unfinished question to the organiser of a meeting. */
export interface MeetingDraft extends DraftSubject {
  readonly text: string;
  /** Stays the same until it is sent, so that it goes out once. */
  readonly sendId: string;
  /** False when the signature is left out. */
  readonly withSignature?: boolean | undefined;
}

/** Keeps the question to an organiser until it is sent or cancelled, whatever else is opened. */
export function useMeetingDraft(inviteId: string) {
  const key = `meeting:${inviteId}`;
  const raw = useSyncExternalStore(subscribe, () => readRaw(key));
  const draft = useMemo(() => parseSaved<MeetingDraft | undefined>(raw, undefined), [raw]);
  const update = (patch: Partial<MeetingDraft>) => {
    if (draft !== undefined) writeRaw(key, JSON.stringify({ ...draft, ...patch }));
  };
  const clearWhen = (isDone: (kept: MeetingDraft) => boolean) => {
    const kept = parseSaved<MeetingDraft | undefined>(readRaw(key), undefined);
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
      const text = draft.text.replace(draft.suggestedText, () => subject.suggestedText);
      update({ ...subject, text });
    },
    cancel: (sendId: string) => clearWhen((kept) => kept.sendId === sendId),
    /** Lets go of the question that was sent, and keeps what was changed in it since. */
    clearSent: (sent: MeetingDraft) =>
      clearWhen((kept) => JSON.stringify(kept) === JSON.stringify(sent)),
  };
}
