import { type Dispatch, type SetStateAction, useMemo, useState } from "react";

import type { AccountSummary, ContactSuggestionView } from "../../../workspace/workspaceTypes.ts";
import { collectPeople, toFirstName } from "../event/eventPeople.ts";
import { addDays, addMonths, toDateKey } from "../times/calendarDates.ts";
import { listGoodTimes, type PersonTimes } from "../times/freeTimes.ts";
import {
  collectRoomEmails,
  filterPlacesForCompany,
  findUnbookableRoom,
  isRoomKnown,
  type KnownTimes,
  listRoomBusy,
} from "../times/roomTimes.ts";
import { cleanTitle } from "../times/titleReading.ts";
import { listBusyDateKeys, useBusyTimes } from "../times/useBusyTimes.ts";
import { judgeTime } from "../times/verdict.ts";
import { toEventSpan } from "../views/calendarEventTimes.ts";
import { listVisibleEvents, type useCalendarVisibility } from "../views/calendarVisibility.ts";
import { isWritableCalendar } from "./calendarEventDraft.ts";
import type { EventForm, EventFormTarget, EventPerson } from "./eventForm.ts";
import { type FormState, readPeopleAgain, startFormState } from "./formState.ts";
import { findInviter, findMissingChoice, hasCall, isForOthers } from "./inviter.ts";
import { listSpanMonths, useFormEvents } from "./useFormEvents.ts";
import { type FormSetup, useFormSetup } from "./useFormSetup.ts";

/** What the form gets from the app around it. */
export interface EventFormContext {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly visibility: Pick<
    ReturnType<typeof useCalendarVisibility>,
    "visibleCals" | "hiddenAccountIds"
  >;
  readonly allowSend: boolean;
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly revision?: number | undefined;
}

function listPersonTimes(
  people: ReadonlyArray<EventPerson>,
  known: KnownTimes,
): ReadonlyArray<PersonTimes> {
  return people.flatMap((person) => {
    const answer = known.get(person.email.toLowerCase());
    if (answer === undefined) return [];
    const { isKnown, busy } = answer;
    return [{ email: person.email, name: toFirstName(person), isKnown, busy }];
  });
}

/** Teams tells the edited meeting itself as busy time of everyone in it, which is no clash. */
function leaveOutEvent(known: KnownTimes, { event }: EventFormTarget): KnownTimes {
  if (event === undefined) return known;
  const inEvent = new Set(
    event.attendees
      .filter((attendee) => attendee.responseStatus !== "declined")
      .map((attendee) => attendee.email.toLowerCase()),
  );
  const isEvent = (span: { readonly startAt: number; readonly endAt: number }) =>
    span.startAt === event.startAt && span.endAt === event.endAt;
  const others = [...known].map(([email, times]) => {
    const busy = inEvent.has(email.toLowerCase())
      ? times.busy.filter((span) => !isEvent(span))
      : times.busy;
    return [email, { ...times, busy }] as const;
  });
  return new Map(others);
}

function checkNewBlocks(
  target: EventFormTarget,
  form: EventForm,
  can: {
    readonly invite: boolean;
    readonly unbookableRoom: EventForm["place"];
    readonly isMeeting: boolean;
    readonly isLoaded: boolean;
    readonly context: Pick<EventFormContext, "nowMs" | "useUtc">;
  },
) {
  if (!can.isLoaded || target.kind !== "new") {
    return { isPastMeeting: false, uninvited: [], unbookableRoom: undefined };
  }
  return {
    isPastMeeting:
      can.isMeeting && toEventSpan(form.times, can.context.useUtc).endAt <= can.context.nowMs,
    uninvited: can.invite ? [] : form.people,
    unbookableRoom: can.unbookableRoom,
  };
}

/** What keeps the form from being saved, and whether it can be. */
function checkForm(
  target: EventFormTarget,
  form: EventForm,
  can: {
    readonly invite: boolean;
    readonly repeat: boolean;
    readonly unbookableRoom: EventForm["place"];
    readonly isMeeting: boolean;
    /** What the person still has to choose before people are invited. */
    readonly missingChoice: ReturnType<typeof findMissingChoice>;
    readonly isLoaded: boolean;
    readonly read: FormState["read"];
    readonly context: Pick<EventFormContext, "allowSend" | "nowMs" | "useUtc">;
  },
) {
  const newBlocks = checkNewBlocks(target, form, can);
  const isRepeatingMeeting = can.isMeeting && form.repeats !== undefined && !can.repeat;
  const needsSend = can.isLoaded && can.isMeeting && !can.context.allowSend;
  const blockers = [
    isRepeatingMeeting,
    newBlocks.isPastMeeting,
    needsSend,
    can.missingChoice !== undefined,
    newBlocks.uninvited.length > 0,
    Boolean(newBlocks.unbookableRoom),
  ];
  const canSave =
    can.isLoaded && isFormFilled(form, can.isMeeting, can.read) && !blockers.includes(true);
  return {
    isRepeatingMeeting,
    ...newBlocks,
    needsSend,
    missingChoice: can.missingChoice,
    canSave,
  };
}

function isFormFilled(
  { title, times, accountId }: EventForm,
  isMeeting: boolean,
  read: FormState["read"],
): boolean {
  const cleaned = read === undefined ? title.trim() : cleanTitle(title, read.time);
  const hasRange = isMeeting ? times.endAt > times.startAt : times.endAt >= times.startAt;
  return cleaned !== "" && hasRange && accountId !== "";
}

/**
 * Looks again who the title names when the calendar can invite other people than before. They can
 * also be loaded after the title was typed.
 */
function useReadPeople(
  [state, setState]: [FormState, Dispatch<SetStateAction<FormState>>],
  people: ReadonlyArray<EventPerson> | undefined,
  options: { readonly todayKey: string; readonly useUtc: boolean },
): void {
  const [readWith, setReadWith] = useState(people);
  if (people === undefined || readWith === people) return;
  setReadWith(people);
  setState(readPeopleAgain(state, { ...options, people }));
}

/** Until a calendar is chosen it is one that can invite people, or else the first one. */
function chooseCalendar(
  form: EventForm,
  setup: FormSetup | undefined,
  accounts: ReadonlyArray<AccountSummary>,
): EventForm {
  if (setup === undefined) return form;
  const calendars = accounts.filter(isWritableCalendar);
  if (calendars.some(({ id }) => id === form.accountId)) return form;
  const isInviting = ({ id }: AccountSummary) =>
    setup.calendars.some((calendar) => calendar.calendarAccountId === id);
  const calendar = calendars.find(isInviting) ?? calendars[0];
  return { ...form, accountId: calendar?.id ?? "", isCalendarChosen: false };
}

interface SurroundingsOptions {
  readonly context: EventFormContext;
  readonly monthKey: string | undefined;
  readonly goodFromKey: string;
}

/** The calendars, people and events around the form. */
function useFormSurroundings(
  target: EventFormTarget,
  filledIn: EventForm,
  options: SurroundingsOptions,
) {
  const { accounts, contacts, visibility, useUtc, revision } = options.context;
  const startKey = toDateKey(filledIn.times.startAt, useUtc);
  const endKey = toDateKey(filledIn.times.endAt, useUtc);
  const { setup, hasFailed, retry } = useFormSetup(target.event?.id, target.kind === "existing");
  const form = chooseCalendar(filledIn, setup, accounts);
  const inviter = findInviter(target, form.accountId, setup);
  const { companyAddress } = inviter;
  const goodEndKey = addDays(options.goodFromKey, 14);
  const shownMonth = options.monthKey ?? startKey;
  const spanMonths = listSpanMonths(startKey, endKey);
  const busyDateKeys = listBusyDateKeys(startKey, endKey, options.goodFromKey);
  const loaded = useFormEvents(
    [
      ...spanMonths,
      ...busyDateKeys,
      shownMonth,
      addMonths(shownMonth, -1),
      addMonths(shownMonth, 1),
    ],
    revision,
    target.event,
  );
  const ownAddresses = useMemo(() => accounts.map(({ address }) => address), [accounts]);
  const people = useMemo(
    () => collectPeople({ events: loaded.all, contacts, ownAddresses, companyAddress }),
    [loaded.all, contacts, ownAddresses, companyAddress],
  );
  const places = useMemo(
    () => filterPlacesForCompany(setup?.places ?? [], companyAddress),
    [setup?.places, companyAddress],
  );
  const events = useMemo(
    () => listVisibleEvents(loaded.others, accounts, visibility),
    [loaded.others, accounts, visibility],
  );
  return {
    form,
    startKey,
    busyDateKeys,
    setup,
    setupFailed: hasFailed,
    retrySetup: retry,
    places,
    inviter,
    people,
    /** The ones that are drawn come first, so that a clash names one of them when it can. */
    ownEvents: [...events, ...loaded.others],
    events,
    hasVerdictLoaded: spanMonths.every(loaded.hasLoaded),
    hasGoodLoaded: loaded.hasLoaded(options.goodFromKey) && loaded.hasLoaded(goodEndKey),
  };
}

function useFormAvailability(
  target: EventFormTarget,
  state: FormState,
  around: ReturnType<typeof useFormSurroundings>,
  options: { readonly context: EventFormContext; readonly isCalendarMissing: boolean },
) {
  const { form, busyDateKeys, inviter } = around;
  const { nowMs, useUtc, revision } = options.context;
  const hasTeams = inviter.teamsAccountId !== undefined;
  const watched = hasTeams && !options.isCalendarMissing ? form.people : [];
  const rooms = collectRoomEmails(hasTeams, around.places, form.place);
  const told = useBusyTimes({
    teamsAccountId: inviter.teamsAccountId,
    emails: [...watched.map(({ email }) => email), ...rooms],
    dateKeys: busyDateKeys,
    useUtc,
    revision,
  });
  const known = leaveOutEvent(told, target);
  const avoid = { own: around.ownEvents, people: listPersonTimes(watched, known), nowMs, useUtc };
  const avoidWithRoom = { ...avoid, people: [...avoid.people, ...listRoomBusy(form.place, known)] };
  const hasGuestsKnown =
    avoid.people.length === watched.length && isRoomKnown(hasTeams, form.place, known);
  return {
    hasTeams,
    watched,
    known,
    avoid,
    goodTimes:
      around.hasGoodLoaded && hasGuestsKnown
        ? listGoodTimes(state.form, state.goodFrom, avoidWithRoom)
        : [],
    verdict:
      around.hasVerdictLoaded && hasGuestsKnown
        ? judgeTime(form.times, avoid, avoidWithRoom)
        : undefined,
  };
}

/** Everything the event form shows: what was filled in, and what follows from it. */
export function useEventForm(target: EventFormTarget, context: EventFormContext) {
  const { nowMs, useUtc } = context;
  const [state, setState] = useState(() => startFormState(target, useUtc));
  const [monthKey, setMonthKey] = useState<string>();
  const goodFromKey = toDateKey(Math.max(nowMs, state.goodFrom), useUtc);
  const around = useFormSurroundings(target, state.form, { context, monthKey, goodFromKey });
  const { form, setup, inviter, events } = around;
  const { canInvite } = inviter;
  const todayKey = toDateKey(nowMs, useUtc);
  useReadPeople([state, setState], canInvite ? around.people.near : undefined, {
    todayKey,
    useUtc,
  });
  const missingChoice = findMissingChoice(target, form, { inviter, setup });
  const isCalendarMissing = missingChoice === "calendar";
  const availability = useFormAvailability(target, state, around, { context, isCalendarMissing });
  const withCall = hasCall(state, inviter, context);
  const isMeeting =
    canInvite && isForOthers(target, form, { hasTeams: availability.hasTeams, withCall });

  return {
    ...around,
    ...availability,
    state,
    setState,
    setMonthKey,
    todayKey,
    canInvite,
    guests: canInvite ? form.people : [],
    busyDays: new Set(events.map(({ dateKey }) => dateKey)),
    withCall,
    isMeeting,
    ...checkForm(target, form, {
      invite: canInvite,
      repeat: inviter.canRepeat,
      unbookableRoom: findUnbookableRoom(form.place, availability.hasTeams, inviter.companyAddress),
      isMeeting,
      missingChoice,
      isLoaded: setup !== undefined,
      read: state.read,
      context,
    }),
  };
}

export type EventFormView = ReturnType<typeof useEventForm>;
