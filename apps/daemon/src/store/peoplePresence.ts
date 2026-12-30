// @effect-diagnostics globalDate:off
import type { DirectMessageView } from "@airdust/contracts";

import { isBotPersonKey } from "./chatAuthorId.ts";
import { type ChatClock, formatChatSince } from "./chatTimeLabels.ts";
import { toPersonKey } from "./personPictures.ts";

/** Whether the person on the other side of a one-to-one chat is there. */
export type PersonPresence = Exclude<DirectMessageView["presence"], "unknown">;

interface SeenPresence {
  readonly presence: PersonPresence;
  readonly atMs: number;
  readonly awaySinceMs?: number | undefined;
}

const FORGOTTEN_AFTER_MS = 4 * 60_000;

/** By account and person. Lives in memory only. What someone was doing earlier is nobody's business. */
const seenByPerson = new Map<string, SeenPresence>();

function toSeenKey(accountId: string, personId: string): string {
  return `${accountId} ${toPersonKey(personId)}`;
}

function isTooOld(seen: SeenPresence): boolean {
  return Date.now() - seen.atMs >= FORGOTTEN_AFTER_MS;
}

function isAway(presence: PersonPresence): boolean {
  return presence === "backSoon" || presence === "idle" || presence === "offline";
}

/** Goes by when they were seen leaving. Someone who was away already may have left at any time. */
function findSeenLeavingMs(before: SeenPresence | undefined): number | undefined {
  if (before === undefined || isTooOld(before)) return undefined;
  return isAway(before.presence) ? before.awaySinceMs : Date.now();
}

/**
 * Remembers how someone was seen just now, in whichever chat that was, and since when they are
 * away: when the provider says they were last active, unless that is yet to come, or else when they
 * were seen leaving.
 */
export function rememberPersonPresence(
  accountId: string,
  personId: string,
  presence: PersonPresence,
  lastActiveMs?: number,
): void {
  const key = toSeenKey(accountId, personId);
  const isKnown = lastActiveMs !== undefined && lastActiveMs <= Date.now();
  const leftMs = isKnown ? lastActiveMs : findSeenLeavingMs(seenByPerson.get(key));
  const awaySinceMs = isAway(presence) ? leftMs : undefined;
  seenByPerson.set(key, { presence, atMs: Date.now(), awaySinceMs });
}

/** Forgets a state that is too old, and returns whether there was one. */
export function forgetOldPresence(accountId: string, personId: string): boolean {
  const key = toSeenKey(accountId, personId);
  const seen = seenByPerson.get(key);
  return seen !== undefined && isTooOld(seen) && seenByPerson.delete(key);
}

/** Clears how someone was seen, e.g. once they are recognised as a bot. */
export function forgetPersonPresence(accountId: string, personId: string): void {
  seenByPerson.delete(toSeenKey(accountId, personId));
}

/** Reads how someone was seen a moment ago and when that was, or nothing. */
export function readPresenceObservation(
  accountId: string,
  personId: string | null | undefined,
): SeenPresence | undefined {
  const seen = seenByPerson.get(toSeenKey(accountId, personId ?? ""));
  return seen === undefined || isTooOld(seen) ? undefined : seen;
}

/** Reads what to show about how someone was seen a moment ago, or nothing. */
export function readShownPresence(
  accountId: string,
  personId: string,
  clock: ChatClock,
): { readonly presence: PersonPresence; readonly awaySince: string | undefined } | undefined {
  const seen = readPresenceObservation(accountId, personId);
  if (seen === undefined) return undefined;
  const { presence, awaySinceMs } = seen;
  return {
    presence,
    awaySince: awaySinceMs === undefined ? undefined : formatChatSince(awaySinceMs, clock),
  };
}

/** Reads how someone was seen a moment ago, or nothing. */
export function readPersonPresence(
  accountId: string,
  personId: string | null | undefined,
): PersonPresence | undefined {
  return readPresenceObservation(accountId, personId)?.presence;
}

/** Everyone's state as text, which differs as soon as one of them does. */
export function describeAllPresence(): string {
  return [...seenByPerson]
    .map(([key, seen]) => `${key} ${isTooOld(seen) ? "" : seen.presence}`)
    .join("\n");
}

/** Extra columns selected on inbox rows so bot DMs never show a presence dot. */
export const INBOX_PEER_COLUMNS_SQL = `
  (SELECT e.value_norm FROM identity_endpoints e
   WHERE e.dm_id = i.channel_id AND e.account_id = i.account_id LIMIT 1) AS peer_value,
  EXISTS (
    SELECT 1 FROM identity_endpoints e
    JOIN chat_people p ON p.account_id = e.account_id AND p.person_key = lower(e.value_norm)
    WHERE e.dm_id = i.channel_id AND e.account_id = i.account_id AND p.is_bot = 1
  ) AS peer_is_bot`;

/** Reads presence for an inbox chat row, always omitting bots. */
export function readPersonPresenceForRow(row: {
  readonly account_id: string;
  readonly peer_value: string | null;
  readonly peer_is_bot: number;
}): PersonPresence | undefined {
  if (row.peer_is_bot === 1 || isBotPersonKey(row.peer_value ?? "")) return undefined;
  return readPersonPresence(row.account_id, row.peer_value);
}
