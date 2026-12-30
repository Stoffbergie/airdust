import type { ScopedDb } from "../../store/ScopedDb.ts";
import { describeSendingIn } from "../sendingNotes.ts";
import { joinParts, oneLine } from "./plainLines.ts";

const LEVELS = {
  read: "read only",
  draft: "read, and write what the person approves",
  write: "read, write what the person approves, and send",
} as const;

/** Says what may be read and written in which accounts, and when each was last read. */
export function writeAccounts(scoped: ScopedDb): string {
  const names = scoped.accounts.map(({ name }) => oneLine(name));
  const lines = scoped.accounts.map((account) => {
    const { lastReadAt } = scoped.readState(account);
    const level = scoped.levelIn(account.id);
    const name = oneLine(account.name);
    const isRepeated = names.indexOf(name) !== names.lastIndexOf(name);
    const note = joinParts([
      isRepeated ? account.id : "",
      level === scoped.level ? "" : LEVELS[level],
      lastReadAt === undefined ? "" : `read ${lastReadAt.slice(0, 16).replace("T", " ")}`,
    ]);
    return note === "" ? name : `${name} (${note})`;
  });
  const ability =
    scoped.level === "write"
      ? `${LEVELS.draft}, and ${describeSendingIn(scoped)}`
      : LEVELS[scoped.level];
  return [`You may ${ability}, in ${String(lines.length)} accounts`, ...lines].join("\n");
}
