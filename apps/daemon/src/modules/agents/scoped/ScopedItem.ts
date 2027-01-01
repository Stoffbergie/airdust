// @effect-diagnostics globalDate:off
/** One readable thing in an allowed account, shaped for an assistant rather than for the UI. */
export interface ScopedItem {
  readonly kind: "mail" | "chat" | "event" | "note" | "reminder" | "draft";
  readonly id: string;
  readonly accountId: string;
  readonly title: string;
  readonly [detail: string]: unknown;
}

/** What to open, and which part of a long conversation. */
export interface ReadRequest {
  readonly id: string;
  /** How many of the newest messages to skip. */
  readonly offset: number | undefined;
  readonly limit: number | undefined;
  /** Goes on right before a message, or after it, instead of with an offset. */
  readonly beside?: { readonly messageId: string; readonly isAfter: boolean } | undefined;
  /** Gives texts with the earlier mails they repeat, however long. */
  readonly isFull: boolean;
}

/** SQL condition that limits a query to the allowed accounts. */
export interface AccountFilter {
  readonly sql: string;
  readonly ids: ReadonlyArray<string>;
}

/** Builds the condition every scoped query must include. */
export function filterAccounts(accountIds: ReadonlyArray<string>): AccountFilter {
  return { sql: `account_id IN (${accountIds.map(() => "?").join(", ")})`, ids: accountIds };
}

/** Formats an instant in the Mac's own time zone with its offset, e.g. `2026-12-08T10:30:00+02:00`. */
export function formatLocalIso(timestampMs: number): string {
  const offsetMinutes = -new Date(timestampMs).getTimezoneOffset();
  const local = new Date(timestampMs + offsetMinutes * 60_000).toISOString().slice(0, 19);
  const absolute = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, "0");
  const minutes = String(absolute % 60).padStart(2, "0");
  return `${local}${offsetMinutes < 0 ? "-" : "+"}${hours}:${minutes}`;
}
