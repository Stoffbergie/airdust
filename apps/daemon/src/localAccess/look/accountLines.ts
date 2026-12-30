import type { ScopedDb } from "../../store/ScopedDb.ts";
import { describeSendingIn } from "../sendingNotes.ts";
import { joinParts, oneLine } from "./plainLines.ts";

const LEVELS = {
  read: "read only",
  draft: "read, and write what the person approves",
  write: "read, write what the person approves, and send",
} as const;

const CALENDAR_NOTES = {
  readOnly: "takes no events, as Apple Calendar allows no changes to it",
  teams: "can take events, with invites and calls through Teams",
  mail: "can take events, with invites by mail",
  alone: "can take events, but without inviting people",
} as const;

const CHANGES_OFF =
  "Calendar changes are turned off in Airdust, so no event can be added before the person turns them on in Settings";

/** Says whether events can be added to a calendar, whatever this connection may do there now. */
function describeCalendar(scoped: ScopedDb, account: ScopedDb["accounts"][number]): string {
  if (account.source !== "calendar") return "";
  if (account.readOnly) return CALENDAR_NOTES.readOnly;
  return CALENDAR_NOTES[scoped.calendar.findInviteKind(account.id) ?? "alone"];
}

function describeRead(lastReadAt: string | undefined, partlyReadAt: string | undefined): string {
  const at = (iso: string) => iso.slice(0, 16).replace("T", " ");
  if (lastReadAt !== undefined) return `read ${at(lastReadAt)}`;
  return partlyReadAt === undefined ? "" : `read ${at(partlyReadAt)}, as far as it tells`;
}

/** Says what may be read and written in which accounts, and when each was last read. */
export function writeAccounts(scoped: ScopedDb): string {
  const names = scoped.accounts.map(({ name }) => oneLine(name));
  const lines = scoped.accounts.map((account) => {
    const { lastReadAt, partlyReadAt } = scoped.readState(account);
    const level = scoped.levelIn(account.id);
    const name = oneLine(account.name);
    const isRepeated = names.indexOf(name) !== names.lastIndexOf(name);
    const note = joinParts([
      isRepeated ? account.id : "",
      level === scoped.level ? "" : LEVELS[level],
      describeCalendar(scoped, account),
      describeRead(lastReadAt, partlyReadAt),
    ]);
    return note === "" ? name : `${name} (${note})`;
  });
  const ability =
    scoped.level === "write"
      ? `${LEVELS.draft}, and ${describeSendingIn(scoped)}`
      : LEVELS[scoped.level];
  const hasCalendar = scoped.accounts.some(({ source }) => source === "calendar");
  return [
    `You may ${ability}, in ${String(lines.length)} accounts`,
    ...lines,
    ...(hasCalendar && !scoped.calendar.canChange ? [CHANGES_OFF] : []),
  ].join("\n");
}
