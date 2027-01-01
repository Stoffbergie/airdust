import type { AccountReadState } from "../../../accounts/store/accountReadState.ts";
import type { ScopedDb } from "../../scoped/ScopedDb.ts";
import { describeSendingIn } from "../sendingNotes.ts";
import { joinParts, oneLine, quote } from "./plainLines.ts";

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

const SENDING_OFF =
  "Sending is turned off in Airdust, so nothing goes out before the person turns it on in Settings";

function describeRead({ lastRead, lastReadAt }: AccountReadState): string {
  if (lastRead === undefined || lastReadAt === undefined) return "";
  const read = `read ${lastReadAt.slice(0, 16).replace("T", " ")}`;
  return lastRead.isWhole ? read : `${read}, as far as it tells`;
}

/** Says what may be read and written in which accounts, and when each was last read if asked. */
export function writeAccounts(
  scoped: ScopedDb,
  { withReadTimes }: { readonly withReadTimes: boolean },
): string {
  const names = scoped.accounts.map(({ name }) => oneLine(name));
  const lines = scoped.accounts.map((account) => {
    const level = scoped.levelIn(account.id);
    const name = oneLine(account.name);
    const isRepeated = names.indexOf(name) !== names.lastIndexOf(name);
    const note = joinParts([
      isRepeated ? account.id : "",
      level === scoped.level ? "" : LEVELS[level],
      describeCalendar(scoped, account),
      withReadTimes ? describeRead(scoped.readState(account)) : "",
    ]);
    return note === "" ? quote(name) : `${quote(name)} (${note})`;
  });
  const ability =
    scoped.level === "write"
      ? `${LEVELS.draft}, and ${describeSendingIn(scoped)}`
      : LEVELS[scoped.level];
  const hasCalendar = scoped.accounts.some(({ source }) => source === "calendar");
  return [
    `You may ${ability}, in ${String(lines.length)} accounts`,
    ...lines,
    ...(scoped.level === "write" && !scoped.canSend ? [SENDING_OFF] : []),
    ...(hasCalendar && !scoped.calendar.canChange ? [CHANGES_OFF] : []),
  ].join("\n");
}
