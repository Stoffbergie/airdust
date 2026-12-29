import type { ScopedDb } from "../../store/ScopedDb.ts";
import { joinParts, oneLine } from "./plainLines.ts";

const LEVELS = {
  read: "read only",
  draft: "read, and write what the person approves",
  write: "read, write what the person approves, and send replies",
} as const;

/** Says what may be read and written in which accounts, and when each was last read. */
export function writeAccounts(scoped: ScopedDb): string {
  const lines = scoped.accounts.map((account) => {
    const { lastReadAt } = scoped.readState(account);
    const level = scoped.levelIn(account.id);
    const note = joinParts([
      level === scoped.level ? "" : LEVELS[level],
      lastReadAt === undefined ? "" : `read ${lastReadAt.slice(0, 16).replace("T", " ")}`,
    ]);
    return note === "" ? oneLine(account.name) : `${oneLine(account.name)} (${note})`;
  });
  return [`You may ${LEVELS[scoped.level]}, in ${String(lines.length)} accounts`, ...lines].join(
    "\n",
  );
}
