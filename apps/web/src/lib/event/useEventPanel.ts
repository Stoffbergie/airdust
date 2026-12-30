import { useCallback, useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { CalendarAttachedItem, MeetingView } from "@airdust/contracts";

import { addMonths, toDateKey } from "../calendarDates.ts";
import type { EventSpan } from "../calendarEventTimes.ts";
import { listVisibleEvents } from "../calendarVisibility.ts";
import type { CalendarEventItem } from "../workspaceTypes.ts";
import { useSavingStep } from "./eventChanges.ts";
import { type EventForm, listInvited, listRooms, startEventForm } from "./eventForm.ts";
import { listNearFree, type TimesToAvoid } from "./freeTimes.ts";
import type { EventFormContext } from "./useEventForm.ts";
import { listSpanMonths, useFormEvents } from "./useFormEvents.ts";
import { judgeTime } from "./verdict.ts";

const NEAR_FREE = { count: 2, stepMinutes: 30 };

/** What can be changed in the panel itself. The rest is for the form. */
export type PanelDraft = Partial<Pick<EventForm, "times" | "notes">>;

interface EventExtras {
  readonly meeting: MeetingView;
  readonly attached: ReadonlyArray<CalendarAttachedItem>;
}

interface ExtrasState {
  readonly eventId?: string | undefined;
  readonly extras?: EventExtras | undefined;
  readonly hasFailed: boolean;
}

/** Loads what can be done with the event and what is kept with it, again after every change. */
function useEventExtras(event: CalendarEventItem) {
  const [state, setState] = useState<ExtrasState>({ hasFailed: false });
  const [failedOn, setFailedOn] = useState<CalendarEventItem["attendees"]>();
  if (failedOn !== undefined && failedOn !== event.attendees) {
    setFailedOn(undefined);
    setState((current) => ({ ...current, hasFailed: false }));
  }
  useEffect(() => {
    if (state.hasFailed) return;
    let isCurrent = true;
    const input = { eventId: event.id };
    void Promise.all([
      callDaemonRpc<MeetingView>("meetings.get", input),
      callDaemonRpc<ReadonlyArray<CalendarAttachedItem>>("calendar.listAttached", input),
    ])
      .then(([meeting, attached]) => {
        if (isCurrent) {
          setState({ eventId: event.id, extras: { meeting, attached }, hasFailed: false });
        }
      })
      .catch(() => {
        if (!isCurrent) return;
        setFailedOn(event.attendees);
        setState((current) => ({ ...current, hasFailed: true }));
      });
    return () => {
      isCurrent = false;
    };
  }, [event.id, event.attendees, state.hasFailed]);
  const extras = state.eventId === event.id ? state.extras : undefined;
  return {
    extras,
    isLoaded: extras !== undefined && !state.hasFailed,
    extrasFailed: state.hasFailed,
    retryExtras: () => {
      setFailedOn(undefined);
      setState((current) => ({ ...current, hasFailed: false }));
    },
    setAttached: (attached: ReadonlyArray<CalendarAttachedItem>) => {
      setState((current) =>
        current.eventId === event.id && current.extras !== undefined
          ? { ...current, extras: { ...current.extras, attached } }
          : current,
      );
    },
  };
}

const isSameTime = (a: EventSpan, b: EventSpan) =>
  a.startAt === b.startAt && a.endAt === b.endAt && a.isAllDay === b.isAllDay;

function clearMatchingDraft(current: PanelDraft, submitted: PanelDraft): PanelDraft {
  const keepTimes =
    submitted.times === undefined ||
    (current.times !== undefined && !isSameTime(current.times, submitted.times));
  const keepNotes = submitted.notes === undefined || current.notes !== submitted.notes;
  return {
    ...(keepTimes && current.times !== undefined && { times: current.times }),
    ...(keepNotes && current.notes !== undefined && { notes: current.notes }),
  };
}

interface PendingSave {
  readonly eventId: string;
  readonly beforeMeeting: MeetingView | undefined;
  readonly values: PanelDraft;
}

const isMeetingSendActive = (meeting: MeetingView | undefined) => {
  const state = meeting?.lastSend?.state;
  return state === "waiting" || state === "sending";
};

function isPendingStale(
  pending: PendingSave | undefined,
  eventId: string,
  isMeeting: boolean,
  meeting: MeetingView | undefined,
): boolean {
  if (pending === undefined) return false;
  if (!isMeeting || pending.eventId !== eventId) return true;
  return pending.beforeMeeting !== meeting && !isMeetingSendActive(meeting);
}

/** What was changed but not saved. Teams edits stay visible until Teams confirms or refuses them. */
function usePanelDraft(
  event: CalendarEventItem,
  isMeeting: boolean,
  meeting: MeetingView | undefined,
) {
  const [draft, setDraft] = useState<PanelDraft>({});
  const [saved, setSaved] = useState<{
    readonly event: CalendarEventItem;
    readonly submitted: PanelDraft;
  }>();
  const [pending, setPending] = useState<PendingSave>();
  const meetingRef = useRef(meeting);
  useEffect(() => {
    meetingRef.current = meeting;
  }, [meeting]);
  if (saved !== undefined && saved.event !== event) {
    setSaved(undefined);
    setDraft((current) => clearMatchingDraft(current, saved.submitted));
  }
  if (isPendingStale(pending, event.id, isMeeting, meeting)) {
    setPending(undefined);
  }
  const change = useCallback((next: PanelDraft) => {
    setDraft((current) => ({ ...current, ...next }));
  }, []);
  const pendingValues = pending?.eventId === event.id ? pending.values : undefined;
  return {
    draft,
    pending: pendingValues,
    change,
    undo: (submitted?: PanelDraft) =>
      setDraft((current) =>
        submitted === undefined ? {} : clearMatchingDraft(current, submitted),
      ),
    markSaved: (submitted: PanelDraft) => {
      if (isMeeting) {
        setPending((current) => ({
          eventId: event.id,
          beforeMeeting: meetingRef.current,
          values: { ...(current?.eventId === event.id ? current.values : {}), ...submitted },
        }));
        setDraft((current) => clearMatchingDraft(current, submitted));
        return;
      }
      setSaved({ event, submitted });
    },
  };
}

/** Whether the chosen time suits the reader, and what does when it or the planned one does not. */
function judgeChoice(planned: EventSpan, chosen: EventSpan, avoid: TimesToAvoid) {
  const verdict = judgeTime(chosen, avoid);
  const asPlanned = { ...planned, endAt: planned.startAt + chosen.endAt - chosen.startAt };
  const hasClashed = judgeTime(asPlanned, avoid).kind === "own";
  const isClashing = hasClashed || verdict.kind === "own";
  const searchBase = verdict.kind === "own" ? chosen : asPlanned;
  const freeStarts =
    !chosen.isAllDay && isClashing ? listNearFree(searchBase, avoid, NEAR_FREE) : [];
  return { verdict, freeStarts };
}

const isUncertainUnsent = (event: CalendarEventItem, meeting: MeetingView | undefined) =>
  event.isUnsent === true && meeting?.lastSend?.state === "uncertain";

const isUncertainCancel = (meeting: MeetingView | undefined) =>
  meeting?.lastSend?.kind === "cancel" && meeting.lastSend.state === "uncertain";

const canRemoveEvent = (
  event: CalendarEventItem,
  meeting: MeetingView | undefined,
  canChange: boolean,
  isReady: boolean,
) =>
  isReady &&
  !isUncertainUnsent(event, meeting) &&
  !isUncertainCancel(meeting) &&
  (canChange || event.isUnsent === true);

const isOpenEvent = (event: CalendarEventItem) => !event.isCancelled && event.isUnsent !== true;

const isSampleInvite = (event: CalendarEventItem) =>
  (event.accountId === "calendar:work" || event.accountId === "calendar:personal") &&
  event.inviteId !== undefined;

const hasUncertainAnswer = (meeting: MeetingView | undefined) =>
  meeting?.lastSend?.kind === "answer" && meeting.lastSend.state === "uncertain";

const canAnswerEvent = (
  event: CalendarEventItem,
  meeting: MeetingView | undefined,
  allowSend: boolean,
) =>
  meeting?.canAnswer === true &&
  !hasUncertainAnswer(meeting) &&
  (allowSend || isSampleInvite(event));

/** Only Teams passes on another time. */
const canAskForTime = (canAnswer: boolean, meeting: MeetingView | undefined) =>
  canAnswer && meeting?.teamsAccountId !== undefined;

const ACTIVE_SEND_STATES = new Set(["waiting", "sending", "uncertain", "held"]);

const hasActiveSend = (meeting: MeetingView | undefined) =>
  meeting?.lastSend !== undefined &&
  meeting.lastSend.isOnlyInCalendar !== true &&
  ACTIVE_SEND_STATES.has(meeting.lastSend.state);

const isSharedEvent = (
  event: CalendarEventItem,
  hasGuests: boolean,
  meeting: MeetingView | undefined,
) => hasGuests || listRooms(event).length > 0 || hasActiveSend(meeting);

const isMailGuarded = (meeting: MeetingView | undefined) =>
  meeting?.mailAccountId !== undefined && !meeting.canChange;

/** What can be done with an event, by its calendar or for everyone in it. */
function readPowers(
  event: CalendarEventItem,
  meeting: MeetingView | undefined,
  options: {
    readonly isLoaded: boolean;
    readonly isInNoCalendar: boolean;
    readonly allowSend: boolean;
  },
) {
  const hasGuests = listInvited(event).length > 0;
  if (options.isInNoCalendar) {
    return {
      hasGuests,
      canChange: false,
      canRemove: true,
      canAnswer: false,
      isMeeting: false,
      canMove: false,
    };
  }
  const isReady = options.isLoaded || event.isCancelled;
  const canChangeForAll = meeting?.canChange === true;
  const isMeeting = canChangeForAll && (isSharedEvent(event, hasGuests, meeting) || !event.canEdit);
  const canChange =
    isReady &&
    !isMailGuarded(meeting) &&
    (!isMeeting || options.allowSend) &&
    (event.canEdit || canChangeForAll);
  const canAnswer = canAnswerEvent(event, meeting, options.allowSend);
  return {
    hasGuests,
    canChange,
    canRemove: canRemoveEvent(event, meeting, canChange, isReady),
    canAnswer,
    /** Whether a change goes through Teams or the mail, because others hear about it. */
    isMeeting,
    /** Whether another time can be saved, or asked for. */
    canMove: isOpenEvent(event) && (canChange || canAskForTime(canAnswer, meeting)),
  };
}

/** Everything the panel of an event shows, with what was changed in it and is not saved yet. */
export function useEventPanel(
  event: CalendarEventItem,
  context: EventFormContext,
  isInNoCalendar = false,
) {
  const { nowMs, useUtc, revision, allowSend } = context;
  const { extras, isLoaded, extrasFailed, retryExtras, setAttached } = useEventExtras(event);
  const powers = readPowers(event, extras?.meeting, { isLoaded, isInNoCalendar, allowSend });
  const { draft, pending, ...drafting } = usePanelDraft(event, powers.isMeeting, extras?.meeting);
  const [monthKey, setMonthKey] = useState<string>();
  const before = startEventForm({ kind: "existing", event }, useUtc);
  const base = { ...before, ...pending };
  const form = { ...base, ...draft };
  const judgedTimes = event.isCancelled ? before.times : form.times;
  const startKey = toDateKey(judgedTimes.startAt, useUtc);
  const endKey = toDateKey(judgedTimes.endAt, useUtc);
  const spanMonths = listSpanMonths(startKey, endKey);
  const beforeMonths = listSpanMonths(
    toDateKey(base.times.startAt, useUtc),
    toDateKey(base.times.endAt, useUtc),
  );
  const loaded = useFormEvents(
    [...spanMonths, ...beforeMonths, addMonths(startKey, 1), monthKey ?? startKey],
    revision,
    event,
  );
  const own = listVisibleEvents(loaded.others, context.accounts, context.visibility);
  const avoid = { own, people: [], nowMs, useUtc };
  const { verdict, freeStarts } = judgeChoice(base.times, judgedTimes, avoid);
  const isSpanRead = spanMonths.every(loaded.hasLoaded);
  const isBeforeRead = beforeMonths.every(loaded.hasLoaded);
  const isMoved = !isSameTime(form.times, base.times);
  const savingStep = useSavingStep(event.id);
  return {
    form,
    /** The form as the event is now, including edits queued for Teams. */
    saved: base,
    ...drafting,
    ...powers,
    isLoaded,
    extrasFailed,
    retryExtras,
    setAttached,
    meeting: extras?.meeting,
    attached: extras?.attached ?? [],
    setMonthKey,
    startKey,
    todayKey: toDateKey(nowMs, useUtc),
    busyDays: new Set(own.map(({ dateKey }) => dateKey)),
    avoid,
    verdict: isSpanRead ? verdict : undefined,
    freeStarts: isSpanRead && isBeforeRead ? freeStarts : [],
    isMoved,
    hasPickedTimes: draft.times !== undefined,
    savingStep,
    isSaving: savingStep !== undefined,
    hasChanges: isMoved || form.notes !== base.notes,
  };
}

export type EventPanelView = ReturnType<typeof useEventPanel>;
