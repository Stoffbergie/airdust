import type { MailCalendarView } from "@airdust/contracts";

import { isEating } from "../times/titleReading.ts";
import { toEventSpan } from "../views/calendarEventTimes.ts";
import { type EventForm, type EventFormTarget, listInvited, listRooms } from "./eventForm.ts";
import type { FormState } from "./formState.ts";
import type { FormSetup } from "./useFormSetup.ts";

/** Who invites the people of a calendar. A calendar has one of the two, or cannot invite anyone. */
export interface Inviter {
  readonly canInvite: boolean;
  readonly teamsAccountId?: string | undefined;
  /** The address that Teams invites from, which says who the colleagues are. */
  readonly companyAddress?: string | undefined;
  readonly mail?: MailCalendarView | undefined;
  /** Whether it can invite people to an event that repeats. */
  readonly canRepeat: boolean;
}

function findTeamsAccount(target: EventFormTarget, accountId: string, setup: FormSetup) {
  if (target.kind === "existing") {
    return setup.meeting?.canChange === true ? setup.meeting.teamsAccountId : undefined;
  }
  return setup.calendars.find((calendar) => calendar.calendarAccountId === accountId)
    ?.teamsAccountId;
}

/** For an event that exists the sender can only be chosen until somebody was invited to it. */
function findMailCalendar(
  target: EventFormTarget,
  accountId: string,
  setup: FormSetup,
): MailCalendarView | undefined {
  const calendar = setup.mailCalendars.find((mail) => mail.calendarAccountId === accountId);
  if (target.kind === "new") return calendar;
  if (setup.meeting?.canChange !== true) return undefined;
  const mailAccountId = setup.meeting.mailAccountId;
  if (mailAccountId === undefined) return undefined;
  const wasTold =
    listInvited(target.event).length > 0 || setup.meeting?.lastSend?.isByMail === true;
  const choices = wasTold ? [] : (calendar?.choices ?? []);
  const address = calendar?.address ?? "";
  return { calendarAccountId: accountId, mailAccountId, address, choices };
}

/** The account that mails the invites. Nothing while the person still has to choose one. */
export function findMailSender(
  { mailAccountId }: Pick<EventForm, "mailAccountId">,
  { mail }: Inviter,
): string | undefined {
  if (mail?.choices.length === 0) return mail.mailAccountId;
  return mail?.choices.find((choice) => choice.mailAccountId === mailAccountId)?.mailAccountId;
}

/** Counts who can invite people. Calendars without an account of their own count as one together. */
function countInviters({ calendars, mailCalendars }: FormSetup): number {
  const byMail = mailCalendars.map(({ mailAccountId, choices }) =>
    choices.length === 0 ? mailAccountId : "to choose",
  );
  return new Set([...calendars.map(({ teamsAccountId }) => teamsAccountId), ...byMail]).size;
}

const readCompany = (address = "") => address.trim().toLowerCase().split("@")[1];

/** The companies the person can invite from. */
function listOwnCompanies({
  calendars,
  mailCalendars,
}: FormSetup): ReadonlySet<string | undefined> {
  const mailAddresses = mailCalendars.flatMap(({ address, choices }) =>
    choices.length === 0 ? [address] : choices.map((choice) => choice.address),
  );
  const teamsAddresses = calendars.map(({ address }) => address);
  return new Set([...teamsAddresses, ...mailAddresses].map((address) => readCompany(address)));
}

/**
 * Whether the calendar the event would go in is only a guess, while it decides who the person
 * invites people as. The one used last is certain when its company is the only one of the person
 * that has colleagues among the guests, or when all calendars invite from the same account.
 */
function isCalendarGuessed(
  { people, isCalendarChosen }: EventForm,
  { companyAddress }: Inviter,
  setup: FormSetup,
): boolean {
  if (isCalendarChosen === true || countInviters(setup) < 2) return false;
  const wasUsedLast = isCalendarChosen === undefined;
  if (!wasUsedLast) return true;
  const guestCompanies = new Set(people.map(({ email }) => readCompany(email)));
  const ownCompanies = listOwnCompanies(setup);
  const invited = [...ownCompanies].filter((company) => guestCompanies.has(company));
  return invited.length !== 1 || invited[0] !== readCompany(companyAddress);
}

/** What the person still has to choose before people are invited, as it is never guessed. */
export function findMissingChoice(
  target: EventFormTarget,
  form: EventForm,
  { inviter, setup }: { readonly inviter: Inviter; readonly setup: FormSetup | undefined },
): "calendar" | "sender" | undefined {
  if (setup === undefined || !inviter.canInvite || form.people.length === 0) return undefined;
  if (target.kind === "new" && isCalendarGuessed(form, inviter, setup)) return "calendar";
  const isSenderMissing = inviter.mail !== undefined && findMailSender(form, inviter) === undefined;
  return isSenderMissing ? "sender" : undefined;
}

/** Finds how the people of an event are invited, once it is known what the calendars can do. */
export function findInviter(
  target: EventFormTarget,
  accountId: string,
  setup: FormSetup | undefined,
): Inviter {
  if (setup === undefined) return { canInvite: false, canRepeat: false };
  const teamsAccountId = findTeamsAccount(target, accountId, setup);
  if (teamsAccountId !== undefined) {
    const calendar = setup.calendars.find((teams) => teams.teamsAccountId === teamsAccountId);
    const canRepeat = calendar?.canRepeat ?? false;
    return { canInvite: true, teamsAccountId, companyAddress: calendar?.address, canRepeat };
  }
  const mail = findMailCalendar(target, accountId, setup);
  return { canInvite: mail !== undefined, mail, canRepeat: false };
}

/**
 * Whether there is a Teams call. A new event gets one until the person says otherwise, but not a
 * lunch, one with a link of its own, one in the past, or one that repeats where that cannot be
 * sent.
 */
export function hasCall(
  { form, readsTitle }: FormState,
  { teamsAccountId, canRepeat }: Inviter,
  {
    allowSend,
    nowMs,
    useUtc,
  }: { readonly allowSend: boolean; readonly nowMs: number; readonly useUtc: boolean },
): boolean {
  const hasTeams = teamsAccountId !== undefined;
  if (form.withCall !== undefined) return form.withCall && (hasTeams || !readsTitle);
  const isPlain = form.place?.kind !== "link" && (form.repeats === undefined || canRepeat);
  const { endAt } = toEventSpan(form.times, useUtc);
  return hasTeams && allowSend && isPlain && endAt > nowMs && !isEating(form.title);
}

/**
 * Whether others hear about the event, also when the last of them was taken off. A new one with a
 * call goes through Teams as well.
 */
export function isForOthers(
  target: EventFormTarget,
  { people, place }: EventForm,
  { hasTeams, withCall }: { readonly hasTeams: boolean; readonly withCall: boolean },
): boolean {
  if (people.length > 0) return true;
  if (target.kind === "existing" && listInvited(target.event).length > 0) return true;
  if (!hasTeams) return false;
  const hadRoom = target.kind === "existing" && listRooms(target.event).length > 0;
  return hadRoom || place?.email !== undefined || (target.kind === "new" && withCall);
}
