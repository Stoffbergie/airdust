import type { PersonPresence } from "../../store/peoplePresence.ts";
import type { PresenceQuestion } from "../chatDriver.ts";
import { asRecord, asString } from "../jsonValue.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { readTeamsTime } from "./teamsCalendar.ts";

/** What someone who is busy is doing, where Teams says more than that. */
const BUSY_WITH: ReadonlyMap<string, PersonPresence> = new Map([
  ["InACall", "call"],
  ["InAConferenceCall", "meeting"],
  ["InAMeeting", "meeting"],
  ["Presenting", "presenting"],
]);

function toPersonPresence(availability: string, activity: string): PersonPresence | undefined {
  if (activity === "OutOfOffice") return "outOfOffice";
  switch (availability) {
    case "Available":
      return "online";
    case "Busy":
    case "BusyIdle":
      return BUSY_WITH.get(activity) ?? "busy";
    case "DoNotDisturb":
      return activity === "Presenting" ? "presenting" : "doNotDisturb";
    case "BeRightBack":
      return "backSoon";
    case "Away":
    case "AvailableIdle":
      return "idle";
    case "Offline":
      return "offline";
    default:
      return undefined;
  }
}

/** Asks Teams whether these people are there. Someone it says nothing about is left out. */
export async function fetchTeamsPresence(
  session: TeamsAuthSession,
  mris: ReadonlyArray<string>,
  onSeen: PresenceQuestion["onSeen"],
  deps?: TeamsApiDeps,
): Promise<void> {
  const peopleMris = mris.filter((mri) => mri.startsWith("8:"));
  if (peopleMris.length === 0) return;
  const response = await requestTeams(
    session,
    {
      operation: "presence",
      url: `${session.presenceService}/v1/presence/getpresence/`,
      method: "POST",
      body: peopleMris.map((mri) => ({ mri })),
      signIn: "people",
    },
    deps,
  );
  const data: unknown = await response.json();
  for (const person of Array.isArray(data) ? data.map(asRecord) : []) {
    const { availability, activity, lastActiveTime } = asRecord(person["presence"]);
    const presence = toPersonPresence(asString(availability), asString(activity));
    const lastActiveMs = readTeamsTime(lastActiveTime);
    if (presence === undefined) continue;
    onSeen(
      asString(person["mri"]).toLowerCase(),
      presence,
      lastActiveMs > 0 ? lastActiveMs : undefined,
    );
  }
}
