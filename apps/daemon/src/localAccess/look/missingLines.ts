import { canHaveKind, type SEARCH_KINDS } from "../../store/scopedSearch.ts";
import type { Reader } from "./entryLines.ts";
import { canReadCalendar, NO_CALENDAR } from "./eventLines.ts";
import { joinParts } from "./plainLines.ts";

export type Kind = (typeof SEARCH_KINDS)[number];

const NAMES = {
  mail: "mail",
  chat: "chats",
  file: "files",
  note: "notes",
  reminder: "reminders",
} as const;

/** What came in or was written down, of which any time can have some. */
export const WRITTEN_KINDS = ["mail", "chat", "note", "reminder"] as const;
export const ALL_KINDS = [...WRITTEN_KINDS, "event"] as const;

/** What was looked for, and in which accounts when not in all. */
interface LookedFor {
  readonly kinds: ReadonlyArray<Kind>;
  readonly accountIds: ReadonlyArray<string> | undefined;
}

/** Says what cannot be read, so that an empty answer is not taken for there being nothing. */
export function describeMissing({ kinds, accountIds }: LookedFor, reader: Reader): string {
  const accounts = reader.scoped.accounts.filter(({ id }) => accountIds?.includes(id) ?? true);
  const missing = kinds.flatMap((kind) => {
    const isMissing = !accounts.some(({ source }) => canHaveKind(source, kind));
    return isMissing && kind !== "event" ? [NAMES[kind]] : [];
  });
  const place = accountIds === undefined ? "here" : "in that account";
  const line = `Cannot be read ${place}, so not searched: ${missing.join(", ")}.`;
  const isCalendarMissing =
    kinds.includes("event") && accountIds === undefined && !canReadCalendar(reader);
  return joinParts([missing.length === 0 ? "" : line, isCalendarMissing ? NO_CALENDAR : ""], " ");
}
