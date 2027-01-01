// @effect-diagnostics globalDate:off
import type { PersonPresence, PersonStatus, SeenPerson } from "../../store/peoplePresence.ts";
import type { PresenceQuestion } from "../chatDriver.ts";
import { htmlToParagraphs } from "../formats/htmlText.ts";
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

const PINNED_MARK = /<\/?pinnednote>/gi;

/** Teams gives an end far away to a status that stays. */
const STAYS_AFTER_MS = Date.UTC(2090, 0);

function readEnd(note: Record<string, unknown>): number | undefined {
  const untilMs = readTeamsTime(note["expiry"]);
  return untilMs < STAYS_AFTER_MS ? untilMs : undefined;
}

function readStatus(value: unknown): PersonStatus {
  const note = asRecord(value);
  const text = asString(note["message"]).replaceAll(PINNED_MARK, "").trim();
  const untilMs = readEnd(note);
  const isOver = untilMs !== undefined && untilMs <= Date.now();
  return { text: isOver ? "" : text, untilMs };
}

/** Out of office goes before whatever else someone is doing, and its reply before no status. */
function readSeenPerson(value: unknown): SeenPerson | undefined {
  const raw = asRecord(value);
  const presence = toPersonPresence(asString(raw["availability"]), asString(raw["activity"]));
  const status = readStatus(raw["note"]);
  const { isOutOfOffice, outOfOfficeNote } = asRecord(raw["calendarData"]);
  if (isOutOfOffice === true || presence === "outOfOffice") {
    const reply = asRecord(outOfOfficeNote);
    const untilMs = readEnd(reply);
    const replyText = htmlToParagraphs(asString(reply["message"])).join(" ");
    const hasStatus = status.text.length > 0;
    return {
      presence: "outOfOffice",
      untilMs,
      status: hasStatus ? status : { text: replyText, untilMs },
    };
  }
  if (presence === undefined) return undefined;
  const lastActiveMs = readTeamsTime(raw["lastActiveTime"]);
  return { presence, status, lastActiveMs: lastActiveMs > 0 ? lastActiveMs : undefined };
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
    const seen = readSeenPerson(person["presence"]);
    if (seen !== undefined) onSeen(asString(person["mri"]).toLowerCase(), seen);
  }
}
