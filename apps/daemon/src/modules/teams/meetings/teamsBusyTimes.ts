// @effect-diagnostics globalDate:off
import type { BusyTimesView } from "@airdust/contracts";

import { asRecord, asRecords, asString } from "../../../formats/jsonValue.ts";
import { DAY_MS } from "../../../store/queryRows.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import { readTeamsTime } from "./teamsCalendar.ts";

const BUSY_STATUSES: Record<string, "busy" | "maybe" | "away" | "free"> = {
  free: "free",
  workingelsewhere: "free",
  tentative: "maybe",
  busy: "busy",
  oof: "away",
};

function parseBusyTimes(value: unknown): BusyTimesView["busy"] | undefined {
  if (!Array.isArray(value)) return undefined;
  const busy: Array<BusyTimesView["busy"][number]> = [];
  for (const item of value.map(asRecord)) {
    const status = BUSY_STATUSES[asString(item["freeBusyStatus"]).toLowerCase()];
    const startAt = readTeamsTime(item["startTime"]);
    const endAt = readTeamsTime(item["endTime"]);
    if (status === undefined || !(endAt > startAt)) return undefined;
    if (status !== "free") busy.push({ startAt, endAt, status });
  }
  return busy;
}

const readDomain = (email: string) => email.toLowerCase().split("@")[1];

/**
 * Asks when people or rooms are busy. Anything unclear counts as not known, and so does an empty
 * answer about someone outside the company, whose calendar Teams cannot see.
 */
export async function fetchTeamsBusyTimes(
  session: TeamsAuthSession,
  query: { readonly emails: ReadonlyArray<string>; readonly fromMs: number; readonly toMs: number },
  deps?: TeamsApiDeps,
): Promise<Array<BusyTimesView>> {
  const from = new Date(query.fromMs).toISOString();
  const response = await requestTeams(
    session,
    {
      operation: "busy times",
      url: `${session.middleTier}/v2.0/me/calendars/schedules`,
      method: "PUT",
      signIn: "people",
      body: {
        attendees: query.emails.map((address) => ({ address, type: "Required" })),
        meetingDurationInMinutes: 30,
        startTime: from,
        endTime: new Date(query.toMs).toISOString(),
        startDate: from,
        startDateTimeZone: "Utc",
        numberOfDays: Math.max(1, Math.ceil((query.toMs - query.fromMs) / DAY_MS)),
        requestType: "AttendeeAvailabilityOnly",
        minimumSuggestionQuality: "Unknown",
      },
    },
    deps,
  );
  const rows = asRecords(await response.json());
  return query.emails.map((email) => {
    const row = rows.find(
      (candidate) => asString(candidate["userPrincipalName"]).toLowerCase() === email.toLowerCase(),
    );
    const busy = parseBusyTimes(row?.["freeBusyEvents"]);
    const isColleague = readDomain(email) === readDomain(session.upn);
    const isKnown = busy !== undefined && (busy.length > 0 || isColleague);
    return { email, isKnown, busy: isKnown ? busy : [] };
  });
}
