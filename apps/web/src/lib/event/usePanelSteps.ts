// @effect-diagnostics cryptoRandomUUID:off
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { CalendarAttachedItem, MeetingAnswer } from "@airdust/contracts";
import { isAllDayLike } from "@airdust/shared/calendarLayout";
import { formatClock } from "@airdust/shared/inboxTime";

import { toEditedTimes, toEventSpan } from "../calendarEventTimes.ts";
import { showFailure, showFailureNotice } from "../notices.ts";
import type { CalendarEventItem } from "../workspaceTypes.ts";
import { changeAtOnce, forgetRefusal } from "./eventChanges.ts";
import { type EventForm, listInvited, listRooms } from "./eventForm.ts";
import {
  answerMeeting,
  answerSampleInvite,
  cancelMeeting,
  sendAgain,
  takeBackSend,
} from "./meetingSends.ts";
import { saveEventForm, type SaveOptions } from "./saveEventForm.ts";
import type { EventPanelView } from "./useEventPanel.ts";

type Step = () => Promise<boolean>;

/** What the panel asks before it goes on. */
type PanelAsk = { readonly kind: "delete" } | { readonly kind: "allow"; readonly step: Step };

function describeDelete(event: CalendarEventItem, view: EventPanelView) {
  if (event.isUnsent === true) return { text: "Take this invite back?", label: "Take back" };
  if (view.isMeeting && view.hasGuests) {
    const text = event.isRecurring
      ? "Cancel only this one for everyone?"
      : "Cancel it for everyone?";
    return { text, label: "Cancel it" };
  }
  if (view.isMeeting && listRooms(event).length > 0) {
    const text = event.isRecurring
      ? "Cancel only this one and release the room?"
      : "Cancel it and release the room?";
    return { text, label: "Cancel it" };
  }
  const text = event.isRecurring
    ? "Delete only this one? The others stay."
    : "Delete it from your calendar?";
  return { text, label: "Delete" };
}

interface StepOptions {
  readonly canWrite: boolean;
  readonly isInNoCalendar: boolean;
  readonly useUtc: boolean;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onDeleteEvent: (eventId: string) => Promise<boolean>;
  readonly onDone: () => void;
  readonly onSavedEventId?: ((eventId: string) => void) | undefined;
}

/** Runs one step at a time. What changes a calendar waits until the reader has allowed that. */
function useAskedSteps({ canWrite, onAllowWriteback }: StepOptions) {
  const [ask, setAskState] = useState<PanelAsk>();
  const [isBusy, setIsBusy] = useState(false);
  const askRef = useRef<PanelAsk>(undefined);
  const busyCountRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      askRef.current = undefined;
    };
  }, []);

  const setAsk = (next: PanelAsk | undefined) => {
    askRef.current = next;
    setAskState(next);
  };
  const run = async (step: Step): Promise<boolean> => {
    if (busyCountRef.current > 0) return false;
    busyCountRef.current += 1;
    setIsBusy(true);
    try {
      return await step();
    } finally {
      busyCountRef.current -= 1;
      setIsBusy(false);
    }
  };
  return {
    ask,
    setAsk,
    isBusy,
    run,
    runAllowed: async (step: Step): Promise<boolean> => {
      if (canWrite) return run(step);
      setAsk({ kind: "allow", step });
      return false;
    },
    allow: () =>
      run(async () => {
        const pending = askRef.current;
        const isAllowed = await onAllowWriteback();
        if (!mountedRef.current || askRef.current !== pending) return false;
        setAsk(undefined);
        if (!isAllowed || pending?.kind !== "allow") return false;
        return pending.step();
      }),
  };
}

const isSampleInvite = (event: CalendarEventItem) =>
  (event.accountId === "calendar:work" || event.accountId === "calendar:personal") &&
  event.inviteId !== undefined;

const needsMeetingLoad = (event: CalendarEventItem) =>
  !event.isCancelled &&
  (listInvited(event).length > 0 || listRooms(event).length > 0 || event.isUnsent === true);

function deleteAtOnce(event: CalendarEventItem): Promise<boolean> {
  return changeAtOnce(event, undefined, async (onFailed) => {
    try {
      await callDaemonRpc("calendar.deleteEvent", { eventId: event.id });
      return true;
    } catch (err) {
      onFailed(err instanceof Error ? err.message : "The calendar did not answer");
      return false;
    }
  });
}

/** Takes the event away, for everyone when others are in it. */
function takeAway(
  event: CalendarEventItem,
  view: EventPanelView,
  onDeleteEvent: StepOptions["onDeleteEvent"],
): Promise<boolean> {
  if (needsMeetingLoad(event) && !view.isLoaded) {
    const text = view.extrasFailed
      ? "This event did not load. Press Try again in the event first"
      : "This event has not loaded yet. Try again in a moment";
    showFailureNotice({ text }, "event-not-loaded");
    return Promise.resolve(false);
  }
  const sent = view.meeting?.lastSend;
  if (event.isUnsent === true && sent !== undefined) {
    if (sent.state === "uncertain") {
      toast("Airdust cannot tell whether this was sent yet. Check Teams or try again.");
      return Promise.resolve(false);
    }
    return takeBackSend(sent.outboxId);
  }
  if (view.isMeeting && !event.isCancelled) {
    if (sent?.kind === "cancel" && sent.state === "uncertain") {
      toast("Airdust cannot tell whether this was cancelled yet. Check again first.");
      return Promise.resolve(false);
    }
    return cancelMeeting(event.id);
  }
  return isAllDayLike(event) ? onDeleteEvent(event.id) : deleteAtOnce(event);
}

/** Teams takes another time only together with maybe or no. */
async function askForTime(
  event: CalendarEventItem,
  view: EventPanelView,
  useUtc: boolean,
): Promise<boolean> {
  const submitted = { times: view.form.times };
  const span = toEventSpan(view.form.times, useUtc);
  const slot = `${formatClock(span.startAt, useUtc)}–${formatClock(span.endAt, useUtc)}`;
  const isAsked = isSampleInvite(event)
    ? await answerSampleInvite(event.inviteId!, "proposed", slot)
    : await answerMeeting(event.id, event.rsvpStatus === "declined" ? "declined" : "maybe", span);
  if (isAsked) view.undo(submitted);
  return isAsked;
}

const readSubmittedDraft = (view: EventPanelView) => ({
  ...(view.isMoved && { times: view.form.times }),
  ...(view.form.notes !== view.saved.notes && { notes: view.form.notes }),
});

function savePanelForm(
  event: CalendarEventItem,
  view: EventPanelView,
  form: EventForm,
  options: StepOptions & Pick<SaveOptions, "forceReminder" | "onFailed">,
): Promise<boolean> {
  if (needsMeetingLoad(event) && !view.isLoaded) return Promise.resolve(false);
  const lastSend = view.meeting?.lastSend;
  const waitingChangeId =
    lastSend?.kind === "change" && lastSend.state === "waiting" ? lastSend.outboxId : undefined;
  return saveEventForm(form, {
    event,
    isNew: false,
    sendId: crypto.randomUUID(),
    isMeeting: view.isMeeting,
    withCall: form.withCall === true,
    useUtc: options.useUtc,
    forceReminder: options.forceReminder,
    onSavedEventId: options.onSavedEventId,
    onFailed: options.onFailed,
    waitingChangeId,
  });
}

/** Whether another time shows at once. Meetings and all-day events wait for their answer. */
const canMoveAtOnce = (event: CalendarEventItem, view: EventPanelView) =>
  view.isMoved &&
  view.form.notes === view.saved.notes &&
  !view.isMeeting &&
  !needsMeetingLoad(event) &&
  !isAllDayLike(event) &&
  !isAllDayLike(view.form.times);

/** Moves the event at once. It goes back when the calendar does not take that. */
async function moveEvent(event: CalendarEventItem, view: EventPanelView, options: StepOptions) {
  const times = toEditedTimes(view.form.times, options.useUtc);
  const isMoved = await changeAtOnce(event, times, (onFailed) =>
    savePanelForm(event, view, view.form, { ...options, onFailed }),
  );
  if (isMoved) view.markSaved({ times });
  else view.undo({ times });
  return isMoved;
}

/** Everything the panel can do with its event. */
export function usePanelSteps(
  event: CalendarEventItem,
  view: EventPanelView,
  options: StepOptions,
) {
  const { ask, setAsk, runAllowed, ...asked } = useAskedSteps(options);
  if (ask?.kind === "delete" && !view.canRemove) setAsk(undefined);
  const save = (form: EventForm, forceReminder = false) =>
    savePanelForm(event, view, form, { ...options, forceReminder });
  const answer = (choice: MeetingAnswer) =>
    isSampleInvite(event)
      ? answerSampleInvite(event.inviteId!, choice)
      : answerMeeting(event.id, choice);
  const runInvite = (step: Step) => (isSampleInvite(event) ? asked.run(step) : runAllowed(step));
  const leavesPanel = !view.isMeeting || event.isCancelled || event.isUnsent === true;
  return {
    ...asked,
    isBusy: asked.isBusy || view.isSaving,
    runAllowed,
    question: ask?.kind === "delete" ? describeDelete(event, view) : undefined,
    isAskingToAllow: ask?.kind === "allow",
    stopAsking: () => setAsk(undefined),
    askToDelete: () => {
      forgetRefusal(event.id);
      setAsk({ kind: "delete" });
    },
    remove: () => {
      const execute = async () => {
        const isGone = await takeAway(event, view, options.onDeleteEvent);
        if (isGone) {
          if (leavesPanel) options.onDone();
          else setAsk(undefined);
        }
        return isGone;
      };
      return options.isInNoCalendar || event.isUnsent === true
        ? asked.run(execute)
        : runAllowed(execute);
    },
    save: () =>
      runAllowed(async () => {
        if (canMoveAtOnce(event, view)) return moveEvent(event, view, options);
        const submitted = readSubmittedDraft(view);
        const isSaved = await save(view.form);
        if (isSaved) view.markSaved(submitted);
        return isSaved;
      }),
    saveReminder: (reminderMinutes: number | null) =>
      runAllowed(() => save({ ...view.saved, reminderMinutes }, true)),
    answer: (choice: MeetingAnswer) => runInvite(() => answer(choice)),
    askForTime: () => runInvite(() => askForTime(event, view, options.useUtc)),
    sendAgain: (outboxId: string) => asked.run(() => sendAgain(outboxId)),
  };
}

/** Keeps mails, notes and files with an event. */
export async function keepWithEvent(
  eventId: string,
  items: ReadonlyArray<CalendarAttachedItem>,
): Promise<boolean> {
  try {
    await callDaemonRpc("calendar.setAttached", { eventId, items });
    return true;
  } catch (err) {
    showFailure(err, "It could not be kept with the event");
    return false;
  }
}
