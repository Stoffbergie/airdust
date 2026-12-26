import type { MeetingAnswer } from "@airdust/contracts";

/** What someone answered to an invite that went out by mail. */
export interface CalendarReply {
  readonly inviteUid: string;
  /** The version of the event it answers, when it says so. */
  readonly sequence: number | undefined;
  readonly answeredAt: number | undefined;
  readonly email: string;
  readonly answer: MeetingAnswer;
}

const ANSWERS: Readonly<Record<string, MeetingAnswer>> = {
  ACCEPTED: "accepted",
  TENTATIVE: "maybe",
  DECLINED: "declined",
};
const STAMP_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

interface CalendarLine {
  readonly name: string;
  readonly parameters: string;
  readonly value: string;
}

/** Reads one line, whose value starts at the first colon outside quotes. */
function readLine(line: string): CalendarLine | undefined {
  const match = /^([A-Za-z-]+)((?:;(?:"[^"]*"|[^":])*)?):(.*)$/.exec(line);
  if (match === null) return undefined;
  const [, name = "", parameters = "", value = ""] = match;
  return { name: name.toUpperCase(), parameters, value: value.trim() };
}

function readStamp(text: string | undefined): number | undefined {
  const parts = STAMP_RE.exec(text ?? "");
  if (parts === null) return undefined;
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = parts
    .slice(1)
    .map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

function readParameter(parameters: string, name: string): string | undefined {
  const wanted = name.toUpperCase();
  for (const match of parameters.matchAll(/;([A-Za-z-]+)=((?:"[^"]*"|[^;])*)/g)) {
    if (match[1]?.toUpperCase() !== wanted) continue;
    const raw = (match[2] ?? "").trim();
    return raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  }
  return undefined;
}

function readEmail(value: string): string {
  const raw = value.replace(/^mailto:/i, "");
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

/** Reads an answer to an invite. Nothing for any other calendar file, or one it cannot read. */
export function readCalendarReply(text: string): CalendarReply | undefined {
  const lines = text
    .replace(/\r?\n[ \t]/g, "")
    .split(/\r?\n/)
    .flatMap((line) => readLine(line) ?? []);
  const eventAt = lines.findIndex(({ name, value }) => name === "BEGIN" && value === "VEVENT");
  const find = (name: string) => lines.slice(eventAt).find((line) => line.name === name);
  const isReply = lines.some(({ name, value }) => name === "METHOD" && /^reply$/i.test(value));
  const attendees = lines.filter(({ name }) => name === "ATTENDEE");
  const [attendee] = attendees;
  const inviteUid = find("UID")?.value;
  if (!isReply || eventAt === -1 || inviteUid === undefined) return undefined;
  if (attendees.length !== 1 || attendee === undefined) return undefined;
  const status = readParameter(attendee.parameters, "PARTSTAT")?.toUpperCase() ?? "";
  const answer = ANSWERS[status];
  if (answer === undefined || find("RECURRENCE-ID") !== undefined) return undefined;
  const sequence = Number(find("SEQUENCE")?.value ?? Number.NaN);
  return {
    inviteUid,
    sequence: Number.isInteger(sequence) ? sequence : undefined,
    answeredAt: readStamp(find("DTSTAMP")?.value),
    email: readEmail(attendee.value),
    answer,
  };
}
