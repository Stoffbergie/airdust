import type { MailCalendarView } from "@airdust/contracts";

import { toEventSpan } from "../calendarEventTimes.ts";
import { type EventForm, type EventFormTarget, listInvited, listRooms } from "./eventForm.ts";
import type { FormState } from "./formState.ts";
import { isEating } from "./titleReading.ts";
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
  return { calendarAccountId: accountId, mailAccountId, choices };
}

/** The account that mails the invites. Nothing while the person still has to choose one. */
export function findMailSender(
  { mailAccountId }: Pick<EventForm, "mailAccountId">,
  { mail }: Inviter,
): string | undefined {
  if (mail?.choices.length === 0) return mail.mailAccountId;
  return mail?.choices.find((choice) => choice.mailAccountId === mailAccountId)?.mailAccountId;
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
