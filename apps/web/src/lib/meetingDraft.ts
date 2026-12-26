// @effect-diagnostics cryptoRandomUUID:off
import { useMemo, useSyncExternalStore } from "react";

import { parseSaved, readRaw, subscribe, writeRaw } from "./draftStorage.ts";
import type { RsvpHorizonView } from "./workspaceTypes.ts";

/** An unfinished question to the organiser of a meeting. */
export interface MeetingDraft {
  /** When the meeting was as this was written. A meeting that moved since needs another question. */
  readonly meetingStartAt: number;
  /** The hour of the day to ask for. */
  readonly hour: number;
  readonly text: string;
  /** Stays the same until it is sent, so that it goes out once. */
  readonly sendId: string;
  /** False when the signature is left out. */
  readonly withSignature?: boolean | undefined;
}

/** Keeps the question to an organiser until it is sent or cancelled, whatever else is opened. */
export function useMeetingDraft({
  inviteId,
  startAt,
}: Pick<RsvpHorizonView, "inviteId" | "startAt">) {
  const key = `meeting:${inviteId}`;
  const raw = useSyncExternalStore(subscribe, () => readRaw(key));
  const saved = useMemo(() => parseSaved<MeetingDraft | undefined>(raw, undefined), [raw]);
  const draft = saved?.meetingStartAt === startAt ? saved : undefined;
  return {
    draft,
    start: (hour: number, text: string) => {
      const started: MeetingDraft = {
        meetingStartAt: startAt,
        hour,
        text,
        sendId: crypto.randomUUID(),
      };
      writeRaw(key, JSON.stringify(started));
    },
    update: (patch: Pick<Partial<MeetingDraft>, "text" | "withSignature">) => {
      if (draft !== undefined) writeRaw(key, JSON.stringify({ ...draft, ...patch }));
    },
    /** Lets go of the question that was sent or cancelled, and keeps one that was started since. */
    clear: (sendId: string) => {
      const kept = parseSaved<MeetingDraft | undefined>(readRaw(key), undefined);
      if (kept?.sendId === sendId) writeRaw(key, "");
    },
  };
}
