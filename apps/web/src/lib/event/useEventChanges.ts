// @effect-diagnostics cryptoRandomUUID:off
import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import { KnownFailure } from "@airdust/shared/knownFailure";

import type { CalendarEventItem } from "../workspaceTypes.ts";
import { type EventForm, startEventForm } from "./eventForm.ts";
import { saveEventForm } from "./saveEventForm.ts";
import type { usePlanFailure } from "./usePlanFailure.ts";

/** Saves a change on top of the event as it is by then, so that nothing else is written over. */
async function saveChange(
  eventId: string,
  change: Partial<EventForm>,
  options: { readonly useUtc: boolean; readonly onFailed: (reason: string) => void },
): Promise<string> {
  const event = await callDaemonRpc<CalendarEventItem | null>("calendar.getEvent", { eventId });
  if (event === null) throw new KnownFailure("This event is no longer in your calendar");
  let savedId = eventId;
  const form = { ...startEventForm({ kind: "existing", event }, options.useUtc), ...change };
  await saveEventForm(form, {
    ...options,
    event,
    isNew: false,
    sendId: crypto.randomUUID(),
    isMeeting: false,
    withCall: false,
    onSavedEventId: (nextId) => {
      savedId = nextId;
    },
  });
  return savedId;
}

/** Saves changes to an event one after another. What was refused is kept while the event is there. */
export function useEventChanges(options: {
  readonly eventId: string | undefined;
  readonly useUtc: boolean;
  readonly problem: ReturnType<typeof usePlanFailure>;
}) {
  const { eventId, useUtc, problem } = options;
  const [unsaved, setUnsaved] = useState<Partial<EventForm>>();
  const refused = useRef<Partial<EventForm>>(undefined);
  const lastSave = useRef<Promise<void>>(undefined);
  /** Which id an event got each time a change moved it. */
  const moves = useRef(new Map<string, string>());

  if (eventId === undefined && unsaved !== undefined) setUnsaved(undefined);
  useEffect(() => {
    if (eventId !== undefined) return;
    refused.current = undefined;
    lastSave.current = undefined;
  }, [eventId]);
  const findLatestId = async (askedId: string): Promise<string> => {
    await lastSave.current;
    let latestId = askedId;
    for (let next = moves.current.get(askedId); next !== undefined;) {
      latestId = next;
      next = moves.current.get(next);
    }
    return latestId;
  };
  const save = (askedId: string, change: Partial<EventForm>): void => {
    setUnsaved((current) => ({ ...current, ...change }));
    const current = findLatestId(askedId).then(async (currentId) => {
      const wanted = { ...refused.current, ...change };
      refused.current = undefined;
      problem.clear();
      const onFailed = (reason: string) => {
        refused.current = wanted;
        problem.fail(`Not saved. ${reason}`, () => save(askedId, {}));
      };
      const savedId = await saveChange(currentId, wanted, { useUtc, onFailed }).catch((err) => {
        onFailed(err instanceof Error ? err.message : "The calendar did not answer");
        return currentId;
      });
      if (lastSave.current === current) setUnsaved(refused.current);
      moves.current.delete(savedId);
      if (savedId !== currentId) moves.current.set(currentId, savedId);
    });
    lastSave.current = current;
  };
  return { unsaved, save, findLatestId };
}
