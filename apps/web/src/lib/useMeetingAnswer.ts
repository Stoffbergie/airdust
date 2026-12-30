// @effect-diagnostics cryptoRandomUUID:off
import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MeetingAnswer, MeetingView } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

interface LoadedMeeting {
  readonly eventId: string;
  readonly revision: number;
  readonly meeting: MeetingView;
}

interface Refusal {
  readonly eventId: string;
  readonly sendKey: string;
  readonly message: string;
}

/** Live meeting answer state and actions backed by `meetings.*` RPCs. */
export interface MeetingAnswerControl {
  readonly meeting: MeetingView | undefined;
  readonly isBusy: boolean;
  readonly errorMessage: string | undefined;
  readonly answer: (choice: MeetingAnswer, replaceOutboxId?: string) => void;
  readonly takeBack: (outboxId: string) => void;
  readonly sendAgain: (outboxId: string) => void;
}

function readErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== "" ? error.message : fallback;
}

function fetchMeeting(eventId: string): Promise<MeetingView | undefined> {
  return callDaemonRpc<MeetingView>("meetings.get", { eventId }).catch(() => undefined);
}

function formatSendKey(meeting: MeetingView | undefined, switchesKey: string): string {
  return `${meeting?.lastSend?.outboxId ?? ""}:${meeting?.lastSend?.state ?? ""}:${switchesKey}`;
}

function isEligibleToAnswer(meeting: MeetingView | undefined): boolean {
  return meeting !== undefined && meeting.canAnswer && meeting.teamsAccountId !== undefined;
}

function useLoadedMeeting(eventId: string, revision: number, isLive: boolean) {
  const [loaded, setLoaded] = useState<LoadedMeeting | undefined>();

  useEffect(() => {
    if (!isLive) return;
    let active = true;
    void fetchMeeting(eventId).then((meeting) => {
      if (!active) return;
      if (meeting !== undefined) {
        setLoaded({ eventId, revision, meeting });
      } else {
        setLoaded((previous) => (previous?.eventId === eventId ? previous : undefined));
      }
    });
    return () => {
      active = false;
    };
  }, [eventId, revision, isLive]);

  const meeting = isLive && loaded?.eventId === eventId ? loaded.meeting : undefined;
  return { meeting, setLoaded };
}

async function takeBackMeeting(outboxId: string, refusalMessage: string): Promise<void> {
  const result = await callDaemonRpc<{ readonly isTakenBack: boolean }>("meetings.takeBack", {
    outboxId,
  });
  if (!result.isTakenBack) throw new KnownFailure(refusalMessage);
}

async function callMeetingAnswer(
  eventId: string,
  answer: MeetingAnswer,
  replaceOutboxId?: string,
): Promise<unknown> {
  if (replaceOutboxId !== undefined) {
    await takeBackMeeting(
      replaceOutboxId,
      "Too late to change. Your earlier answer is already on its way",
    );
  }
  return callDaemonRpc("meetings.answer", { sendId: crypto.randomUUID(), eventId, answer });
}

function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

function useMeetingRunner(params: {
  readonly eventId: string;
  readonly revision: number;
  readonly isLive: boolean;
  readonly meeting: MeetingView | undefined;
  readonly switchesKey: string;
  readonly setLoaded: (value: LoadedMeeting | undefined) => void;
}) {
  const { eventId, revision, isLive, meeting, switchesKey, setLoaded } = params;
  const [busyEventId, setBusyEventId] = useState<string | undefined>();
  const [refusal, setRefusal] = useState<Refusal | undefined>();
  const isBusy = busyEventId === eventId;
  const sendKey = formatSendKey(meeting, switchesKey);
  const latestEventId = useLatestRef(eventId);
  const latestSwitches = useLatestRef(switchesKey);
  const errorMessage =
    refusal?.eventId === eventId && refusal.sendKey === sendKey ? refusal.message : undefined;

  const runAction = (action: () => Promise<unknown>, fallbackError: string) => {
    if (!isLive || isBusy) return;
    const targetId = eventId;
    setBusyEventId(targetId);
    setRefusal(undefined);
    void action()
      .then(async () => {
        const next = await fetchMeeting(targetId);
        if (next !== undefined && latestEventId.current === targetId) {
          setLoaded({ eventId: targetId, revision, meeting: next });
        }
      })
      .catch(async (error: unknown) => {
        const next = await fetchMeeting(targetId);
        if (latestEventId.current !== targetId) return;
        if (next !== undefined) setLoaded({ eventId: targetId, revision, meeting: next });
        setRefusal({
          eventId: targetId,
          sendKey: formatSendKey(next ?? meeting, latestSwitches.current),
          message: readErrorMessage(error, fallbackError),
        });
      })
      .finally(() => {
        setBusyEventId((current) => (current === targetId ? undefined : current));
      });
  };

  return { isBusy, errorMessage, runAction };
}

/** Reads whether an invite can be answered through Teams and sends, takes back, or retries it. */
export function useMeetingAnswer(
  eventId: string,
  revision: number,
  isLive: boolean,
  switchesKey: string,
): MeetingAnswerControl {
  const { meeting, setLoaded } = useLoadedMeeting(eventId, revision, isLive);
  const { isBusy, errorMessage, runAction } = useMeetingRunner({
    eventId,
    revision,
    isLive,
    meeting,
    switchesKey,
    setLoaded,
  });

  return {
    meeting,
    isBusy,
    errorMessage,
    answer: (choice, replaceOutboxId) => {
      if (isEligibleToAnswer(meeting)) {
        runAction(
          () => callMeetingAnswer(eventId, choice, replaceOutboxId),
          "Could not send your answer",
        );
      }
    },
    takeBack: (outboxId) =>
      runAction(
        () => takeBackMeeting(outboxId, "Too late to undo. Your answer may already be on its way"),
        "Could not take back your answer",
      ),
    sendAgain: (outboxId) => {
      if (isEligibleToAnswer(meeting)) {
        runAction(
          () => callDaemonRpc("meetings.sendAgain", { outboxId }),
          "Could not send your answer again",
        );
      }
    },
  };
}
