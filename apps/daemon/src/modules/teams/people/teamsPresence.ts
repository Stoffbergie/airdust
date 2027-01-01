// @effect-diagnostics globalDate:off
import { htmlToParagraphs } from "../../../formats/htmlText.ts";
import { asRecord, asString } from "../../../formats/jsonValue.ts";
import type { PresenceQuestion } from "../../chat/sync/chatDriver.ts";
import type {
  PersonPresence,
  PersonStatus,
  SeenPerson,
} from "../../presence/store/peoplePresence.ts";
import { readTeamsTime } from "../meetings/teamsCalendar.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";

/** What someone who is busy is doing, where Teams says more than that. */
const BUSY_WITH: ReadonlyMap<string, PersonPresence> = new Map([
  ["InACall", "call"],
  ["InAConferenceCall", "meeting"],
  ["InAMeeting", "meeting"],
  ["Presenting", "presenting"],
]);

function toPersonPresence(availability: string, activity: string): PersonPresence | undefined {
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

/** Out of office says nothing about whether someone is there. Its reply goes before no status. */
function readSeenPerson(value: unknown): SeenPerson | undefined {
  const raw = asRecord(value);
  const presence = toPersonPresence(asString(raw["availability"]), asString(raw["activity"]));
  const status = readStatus(raw["note"]);
  const { isOutOfOffice, outOfOfficeNote } = asRecord(raw["calendarData"]);
  const lastActiveTime = readTeamsTime(raw["lastActiveTime"]);
  const lastActiveMs = lastActiveTime > 0 ? lastActiveTime : undefined;
  if (isOutOfOffice === true || raw["activity"] === "OutOfOffice") {
    const reply = asRecord(outOfOfficeNote);
    const untilMs = readEnd(reply);
    const replyText = htmlToParagraphs(asString(reply["message"])).join(" ");
    const hasStatus = status.text.length > 0;
    return {
      presence: presence ?? "outOfOffice",
      lastActiveMs,
      outOfOffice: { untilMs },
      status: hasStatus ? status : { text: replyText, untilMs },
    };
  }
  return presence && { presence, status, lastActiveMs };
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
