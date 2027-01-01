// @effect-diagnostics globalDate:off
import { timeOnDay } from "@airdust/shared/inbox/inboxTime";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  isBusyDayDue,
  noteBusyDayAsked,
  rememberBusyDay,
} from "../../people/store/peopleBusyTimes.ts";
import { toPersonKey } from "../../people/store/personPictures.ts";
import { hasBusyUntil, readPersonPresence } from "../../presence/store/peoplePresence.ts";
import type { ChatDriver } from "../sync/chatDriver.ts";
import { isChatAccountPaused, noteChatProblem } from "../sync/chatReach.ts";

const MAX_PEOPLE_ASKED = 20;

/** Finds the addresses of people, which their calendars go by. */
function readAddresses(store: StoreDb, accountId: string, personIds: ReadonlyArray<string>) {
  return sqlAll<{ readonly person_key: string; readonly email: string }>(
    store.db,
    `SELECT person_key, email FROM chat_people
     WHERE account_id = ? AND email LIKE '%@%' AND is_bot = 0 AND is_self = 0
       AND person_key IN (SELECT value FROM json_each(?))`,
    accountId,
    JSON.stringify(personIds.map(toPersonKey)),
  );
}

/**
 * Asks when these people are busy today, where the provider knows their calendars. Returns whether
 * it answered. Without an answer only the times are missing.
 */
export async function readBusyDays(
  store: StoreDb,
  { accountId, fetchBusyTimes }: ChatDriver,
  personIds: ReadonlyArray<string>,
): Promise<boolean> {
  if (fetchBusyTimes === undefined || isChatAccountPaused(accountId)) return false;
  const due = personIds.filter((id) => isBusyDayDue(accountId, id));
  const people = readAddresses(store, accountId, due).slice(0, MAX_PEOPLE_ASKED);
  if (people.length === 0) return false;
  for (const { person_key: person } of people) noteBusyDayAsked(accountId, person);
  const nowMs = Date.now();
  const dayMs = timeOnDay(nowMs, {});
  const answers = await fetchBusyTimes({
    emails: people.map(({ email }) => email),
    fromMs: dayMs,
    toMs: timeOnDay(nowMs, { dayOffset: 1 }),
  }).catch((err: unknown) => {
    noteChatProblem(accountId, err);
    return undefined;
  });
  if (answers === undefined) return false;
  for (const { person_key: person, email } of people) {
    const answer = answers.find((candidate) => candidate.email === email);
    const busy = answer?.isKnown === true ? answer.busy : undefined;
    rememberBusyDay(accountId, person, { dayMs, busy });
  }
  return true;
}

/** Asks it only for those who are in something that may end at a planned time. */
export function readBusyDaysOfBusy(
  store: StoreDb,
  driver: ChatDriver,
  personIds: ReadonlyArray<string>,
): Promise<boolean> {
  const isInSomething = (id: string) => hasBusyUntil(readPersonPresence(driver.accountId, id));
  return readBusyDays(store, driver, personIds.filter(isInSomething));
}
