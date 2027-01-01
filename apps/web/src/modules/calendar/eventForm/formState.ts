import { isSamePerson } from "../event/eventPeople.ts";
import { DAY_BEFORE_AT_NINE, TEN_MINUTES } from "../event/reminders.ts";
import { toDateKey } from "../times/calendarDates.ts";
import { atMinute, MINUTE_MS, moveStartTo, moveToDay } from "../times/formTimes.ts";
import type { TimeInText } from "../times/timeInText.ts";
import { cleanTitle, type ReadTitle, readTitle } from "../times/titleReading.ts";
import type { EventSpan } from "../views/calendarEventTimes.ts";
import {
  type EventForm,
  type EventFormTarget,
  type EventPerson,
  startEventForm,
} from "./eventForm.ts";

type Said = Omit<TimeInText, "ranges">;

/** The form, and what was read from its title while that is being typed. */
export interface FormState {
  readonly form: EventForm;
  /** What the title says, until the person is done typing it. */
  readonly read?: ReadTitle | undefined;
  /** Whether the title is read. The name of an event that exists says nothing about when it is. */
  readonly readsTitle: boolean;
  /** When it is without what the title says, which is there again when those words go. */
  readonly unsaid: EventSpan;
  /** What the title said when another time was chosen, so that the choice stays. */
  readonly overruled: Said;
  /** People who came from the title and leave with it. */
  readonly named: ReadonlyArray<EventPerson>;
  /** People who are in the title but were taken off. */
  readonly refused: ReadonlyArray<EventPerson>;
  /** The start that good times are looked for from. */
  readonly goodFrom: number;
  /** Remembered reminder choices when toggling between timed and all-day events. */
  readonly savedReminders: {
    readonly timed?: number | null | undefined;
    readonly allDay?: number | null | undefined;
  };
}

export function startFormState(target: EventFormTarget, useUtc: boolean): FormState {
  const form = startEventForm(target, useUtc);
  return {
    form,
    readsTitle: target.kind === "new" && !target.event && target.filled?.title === undefined,
    unsaid: form.times,
    overruled: {},
    named: [],
    refused: [],
    goodFrom: form.times.startAt,
    savedReminders: form.times.isAllDay
      ? { allDay: form.reminderMinutes }
      : { timed: form.reminderMinutes },
  };
}

function storeReminder(
  savedReminders: FormState["savedReminders"],
  isAllDay: boolean,
  reminderMinutes: number | null,
): FormState["savedReminders"] {
  return isAllDay
    ? { ...savedReminders, allDay: reminderMinutes }
    : { ...savedReminders, timed: reminderMinutes };
}

export function changeForm(state: FormState, change: Partial<EventForm>): FormState {
  const form = { ...state.form, ...change };
  const savedReminders =
    change.reminderMinutes === undefined
      ? state.savedReminders
      : storeReminder(state.savedReminders, form.times.isAllDay, change.reminderMinutes);
  if (change.times === undefined) return { ...state, form, savedReminders };
  return {
    ...state,
    form,
    savedReminders,
    unsaid: change.times,
    overruled: state.read?.time ?? {},
  };
}

function fitReminder(
  state: FormState,
  isAllDay: boolean,
): {
  readonly reminderMinutes: number | null;
  readonly savedReminders: FormState["savedReminders"];
} {
  const { form, savedReminders } = state;
  if (isAllDay === form.times.isAllDay) {
    return { reminderMinutes: form.reminderMinutes, savedReminders };
  }
  const nextSaved = storeReminder(savedReminders, form.times.isAllDay, form.reminderMinutes);
  const previous = isAllDay ? nextSaved.allDay : nextSaved.timed;
  if (previous !== undefined) return { reminderMinutes: previous, savedReminders: nextSaved };
  if (form.reminderMinutes === null) return { reminderMinutes: null, savedReminders: nextSaved };
  return {
    reminderMinutes: isAllDay ? DAY_BEFORE_AT_NINE : TEN_MINUTES,
    savedReminders: nextSaved,
  };
}

/** Moves the event. On another day good times are looked for from there. */
export function moveForm(state: FormState, times: EventSpan, useUtc: boolean): FormState {
  const isOtherDay = toDateKey(times.startAt, useUtc) !== toDateKey(state.goodFrom, useUtc);
  const { reminderMinutes, savedReminders } = fitReminder(state, times.isAllDay);
  return {
    ...changeForm(state, { times, reminderMinutes }),
    savedReminders,
    goodFrom: isOtherDay ? times.startAt : state.goodFrom,
  };
}

/** What the title says besides what a later choice took the place of. */
function listNews({ ranges: _ranges, ...time }: TimeInText, overruled: Said): Said {
  const news = Object.entries(time).filter(
    ([part, value]) => overruled[part as keyof Said] !== value,
  );
  return Object.fromEntries(news);
}

/** Moves the event to when the title says it is. What that leaves open stays as it was. */
function applySaid(unsaid: EventSpan, said: Said, useUtc: boolean): EventSpan {
  const { dateKey, startMinute, endMinute, lengthMinutes } = said;
  const onDay = dateKey === undefined ? unsaid : moveToDay(unsaid, dateKey, useUtc);
  const dayKey = toDateKey(onDay.startAt, useUtc);
  const times =
    startMinute === undefined
      ? onDay
      : { ...moveStartTo(onDay, atMinute(dayKey, startMinute, useUtc)), isAllDay: false };
  if (lengthMinutes !== undefined) {
    return { ...times, endAt: times.startAt + lengthMinutes * MINUTE_MS };
  }
  const endAt = endMinute === undefined ? times.endAt : atMinute(dayKey, endMinute, useUtc);
  return endAt > times.startAt ? { ...times, endAt } : times;
}

/** What the title of a new event is read with. */
interface TitleOptions {
  readonly todayKey: string;
  readonly people: ReadonlyArray<EventPerson>;
  readonly useUtc: boolean;
}

/** Invites who the title names. Who came from it before leaves when it names them no more. */
function takePeople(state: FormState, people: ReadonlyArray<EventPerson>): FormState {
  const isRead = (person: EventPerson) => people.some((other) => isSamePerson(person, other));
  const refused = state.refused.filter(isRead);
  const gone = state.named.filter((person) => !isRead(person));
  const staying = state.form.people.filter(
    (person) => !gone.some((other) => isSamePerson(person, other)),
  );
  const added = people.filter(
    (person) => ![...staying, ...refused].some((other) => isSamePerson(person, other)),
  );
  return {
    ...state,
    form: { ...state.form, people: [...staying, ...added] },
    named: [...state.named.filter(isRead), ...added],
    refused,
  };
}

/**
 * Reads the title of a new event with every key, and fills in the day, the time and the people that
 * were typed into it. Words that are gone or became others, as "Mon" in "Monthly", undo what they
 * did.
 */
export function typeTitle(state: FormState, title: string, options: TitleOptions): FormState {
  if (!state.readsTitle) return changeForm(state, { title });
  const read = readTitle(title, options);
  const times = applySaid(state.unsaid, listNews(read.time, state.overruled), options.useUtc);
  const { reminderMinutes, savedReminders } = fitReminder(state, times.isAllDay);
  const hasMoved = times.startAt !== state.form.times.startAt;
  const typed = {
    ...state,
    form: { ...state.form, title, times, reminderMinutes },
    savedReminders,
    read,
    goodFrom: hasMoved ? times.startAt : state.goodFrom,
  };
  return takePeople(typed, read.people);
}

/** Looks again who the title names, once other people are known or for another calendar. */
export function readPeopleAgain(state: FormState, options: TitleOptions): FormState {
  if (!state.readsTitle) return state;
  const read = readTitle(state.form.title, options);
  if (state.read !== undefined) return takePeople({ ...state, read }, read.people);
  const kept = state.named.filter(
    (person) => !read.people.some((other) => isSamePerson(person, other)),
  );
  return takePeople(state, [...kept, ...read.people]);
}

/** Leaves only the name of the event in the title, once the person is done typing it. */
export function settleTitle(state: FormState): FormState {
  if (state.read === undefined) return state;
  const title = cleanTitle(state.form.title, state.read.time);
  const { times } = state.form;
  return { ...changeForm(state, { title }), read: undefined, unsaid: times, overruled: {} };
}

export function addPerson(state: FormState, person: EventPerson): FormState {
  const { people } = state.form;
  if (people.some((other) => isSamePerson(other, person))) return state;
  return changeForm(state, { people: [...people, person] });
}

export function removePerson(state: FormState, person: EventPerson): FormState {
  const isOther = (other: EventPerson) => !isSamePerson(other, person);
  return {
    ...changeForm(state, { people: state.form.people.filter(isOther) }),
    named: state.named.filter(isOther),
    refused: [...state.refused.filter(isOther), person],
  };
}
