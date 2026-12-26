import { type Dispatch, type SetStateAction, useMemo, useState } from "react";

import { addDays, addMonths, toDateKey } from "../calendarDates.ts";
import { isWritableCalendar } from "../calendarEventDraft.ts";
import { toEventSpan } from "../calendarEventTimes.ts";
import { filterVisibleEvents, type useCalendarVisibility } from "../calendarVisibility.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  ContactSuggestionView,
} from "../workspaceTypes.ts";
import {
  type EventForm,
  type EventFormTarget,
  type EventPerson,
  listInvited,
  listRooms,
} from "./eventForm.ts";
import { collectPeople, toFirstName } from "./eventPeople.ts";
import { type FormState, readPeopleAgain, startFormState } from "./formState.ts";
import { listGoodTimes, type PersonTimes } from "./freeTimes.ts";
import {
  collectRoomEmails,
  filterPlacesForCompany,
  findUnbookableRoom,
  isRoomKnown,
  type KnownTimes,
  listRoomBusy,
} from "./roomTimes.ts";
import { cleanTitle, isEating } from "./titleReading.ts";
import { listBusyDateKeys, useBusyTimes } from "./useBusyTimes.ts";
import { listSpanMonths, useFormEvents } from "./useFormEvents.ts";
import { type FormSetup, useFormSetup } from "./useFormSetup.ts";
import { judgeTime } from "./verdict.ts";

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

function findTeamsAccount(
  target: EventFormTarget,
  accountId: string,
  setup: FormSetup | undefined,
): string | undefined {
  if (target.kind === "existing") {
    return setup?.meeting?.canChange === true ? setup.meeting.teamsAccountId : undefined;
  }
  return setup?.calendars.find((calendar) => calendar.calendarAccountId === accountId)
    ?.teamsAccountId;
}

/** The address that people are invited from, which says who the colleagues are. */
function findCompanyAddress(teamsAccountId: string | undefined, setup: FormSetup | undefined) {
  return setup?.calendars.find((calendar) => calendar.teamsAccountId === teamsAccountId)?.address;
}

/**
 * Whether there is a Teams call. A new event gets one until the person says otherwise, but not a
 * lunch, one with a link of its own, one in the past, or one that repeats.
 */
function hasCall(
  { form, readsTitle }: FormState,
  canInvite: boolean,
  { allowSend, nowMs, useUtc }: Pick<EventFormContext, "allowSend" | "nowMs" | "useUtc">,
) {
  if (form.withCall !== undefined) return form.withCall && (canInvite || !readsTitle);
  const isPlain = form.place?.kind !== "link" && form.repeats === undefined;
  const { endAt } = toEventSpan(form.times, useUtc);
  return canInvite && allowSend && isPlain && endAt > nowMs && !isEating(form.title);
}

const hasGuests = (event: CalendarEventItem) =>
  listInvited(event).length > 0 || listRooms(event).length > 0;

/** Whether other people hear about it, so that Teams has to do it instead of the calendar. */
function isTeamsMeeting(target: EventFormTarget, state: FormState, withCall: boolean): boolean {
  const { people, place } = state.form;
  const needsTeams = target.kind === "existing" ? hasGuests(target.event) : withCall;
  return needsTeams || people.length > 0 || place?.email !== undefined;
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

/** What keeps the form from being saved, and whether it can be. */
function checkForm(
  target: EventFormTarget,
  form: EventForm,
  can: {
    readonly invite: boolean;
    readonly unbookableRoom: EventForm["place"];
    readonly isMeeting: boolean;
    readonly isLoaded: boolean;
    readonly read: FormState["read"];
    readonly context: Pick<EventFormContext, "allowSend" | "nowMs" | "useUtc">;
  },
) {
  const { allowSend, nowMs, useUtc } = can.context;
  const isNewLoaded = can.isLoaded && target.kind === "new";
  const isFilledIn = isFormFilled(form, can.isMeeting, can.read);
  const isRepeatingMeeting = can.isMeeting && form.repeats !== undefined;
  const isPastMeeting =
    isNewLoaded && can.isMeeting && toEventSpan(form.times, useUtc).endAt <= nowMs;
  const needsSend = can.isLoaded && can.isMeeting && !allowSend;
  const uninvited = isNewLoaded && !can.invite ? form.people : [];
  const unbookableRoom = isNewLoaded ? can.unbookableRoom : undefined;
  const isBlocked = [
    isRepeatingMeeting,
    isPastMeeting,
    needsSend,
    uninvited.length > 0,
    Boolean(unbookableRoom),
  ];
  return {
    isRepeatingMeeting,
    isPastMeeting,
    needsSend,
    /** People who were chosen before a calendar that cannot invite anyone. */
    uninvited,
    /** A room that does not belong to the chosen calendar. */
    unbookableRoom,
    canSave: can.isLoaded && isFilledIn && !isBlocked.some(Boolean),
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
  return { ...form, accountId: calendar?.id ?? "" };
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
  const teamsAccountId = findTeamsAccount(target, form.accountId, setup);
  const companyAddress = findCompanyAddress(teamsAccountId, setup);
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
  const ownEvents = useMemo(
    () => loaded.all.filter(({ id }) => id !== target.event?.id),
    [loaded.all, target.event?.id],
  );
  const events = useMemo(
    () => filterVisibleEvents(ownEvents, accounts, visibility),
    [ownEvents, accounts, visibility],
  );
  return {
    form,
    startKey,
    busyDateKeys,
    setup,
    setupFailed: hasFailed,
    retrySetup: retry,
    places,
    teamsAccountId,
    companyAddress,
    people,
    ownEvents,
    events,
    hasVerdictLoaded: spanMonths.every(loaded.hasLoaded),
    hasGoodLoaded: loaded.hasLoaded(options.goodFromKey) && loaded.hasLoaded(goodEndKey),
  };
}

/** Everything the event form shows: what was filled in, and what follows from it. */
export function useEventForm(target: EventFormTarget, context: EventFormContext) {
  const { nowMs, useUtc } = context;
  const [state, setState] = useState(() => startFormState(target, useUtc));
  const [monthKey, setMonthKey] = useState<string>();
  const goodFromKey = toDateKey(Math.max(nowMs, state.goodFrom), useUtc);
  const around = useFormSurroundings(target, state.form, { context, monthKey, goodFromKey });
  const { form, busyDateKeys, setup, teamsAccountId, events } = around;

  const canInvite = teamsAccountId !== undefined;
  const todayKey = toDateKey(nowMs, useUtc);
  useReadPeople([state, setState], canInvite ? around.people.near : undefined, {
    todayKey,
    useUtc,
  });
  const guests = canInvite ? form.people : [];
  const rooms = collectRoomEmails(canInvite, around.places, form.place);
  const told = useBusyTimes({
    teamsAccountId,
    emails: [...guests.map(({ email }) => email), ...rooms],
    dateKeys: busyDateKeys,
    useUtc,
    revision: context.revision,
  });
  const known = leaveOutEvent(told, target);
  const avoid = { own: around.ownEvents, people: listPersonTimes(guests, known), nowMs, useUtc };
  const avoidWithRoom = { ...avoid, people: [...avoid.people, ...listRoomBusy(form.place, known)] };
  const hasGuestsKnown =
    avoid.people.length === guests.length && isRoomKnown(canInvite, form.place, known);

  const withCall = hasCall(state, canInvite, context);
  const isMeeting = canInvite && isTeamsMeeting(target, state, withCall);

  return {
    ...around,
    state,
    setState,
    setMonthKey,
    todayKey,
    canInvite,
    guests,
    known,
    avoid,
    busyDays: new Set(events.map(({ dateKey }) => dateKey)),
    withCall,
    isMeeting,
    ...checkForm(target, form, {
      invite: canInvite,
      unbookableRoom: findUnbookableRoom(form.place, canInvite, around.companyAddress),
      isMeeting,
      isLoaded: setup !== undefined,
      read: state.read,
      context,
    }),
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

export type EventFormView = ReturnType<typeof useEventForm>;
