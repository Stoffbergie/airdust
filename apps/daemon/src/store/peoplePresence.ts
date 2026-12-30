// @effect-diagnostics globalDate:off
import type { DirectMessageView } from "@airdust/contracts";

import { isBotPersonKey } from "./chatAuthorId.ts";
import {
  type ChatClock,
  formatChatMessageTime,
  formatChatSince,
  formatChatUntil,
} from "./chatTimeLabels.ts";
import { findBusyUntil } from "./peopleBusyTimes.ts";
import { toPersonKey } from "./personPictures.ts";

/** Whether the person on the other side of a one-to-one chat is there. */
export type PersonPresence = Exclude<DirectMessageView["presence"], "unknown">;

/** What someone wrote about themselves, empty when they wrote nothing. */
export interface PersonStatus {
  readonly text: string;
  readonly untilMs?: number | undefined;
}

/** What the provider says about whether someone is there. */
export interface SeenPerson {
  readonly presence: PersonPresence;
  /** When they were last active, if it says. */
  readonly lastActiveMs?: number | undefined;
  /** Until when that state lasts, if it says. */
  readonly untilMs?: number | undefined;
  /** Left out when it was not asked for. */
  readonly status?: PersonStatus | undefined;
}

interface SeenPresence extends Omit<SeenPerson, "lastActiveMs"> {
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
 * were seen leaving. What they wrote stays as it was when nobody asked for it.
 */
export function rememberPersonPresence(
  accountId: string,
  personId: string,
  { presence, lastActiveMs, untilMs, status }: SeenPerson,
): void {
  const key = toSeenKey(accountId, personId);
  const before = seenByPerson.get(key);
  const isKnown = lastActiveMs !== undefined && lastActiveMs <= Date.now();
  const leftMs = isKnown ? lastActiveMs : findSeenLeavingMs(before);
  const awaySinceMs = isAway(presence) ? leftMs : undefined;
  seenByPerson.set(key, {
    presence,
    atMs: Date.now(),
    awaySinceMs,
    untilMs,
    status: status ?? before?.status,
  });
}

/** Remembers what someone who was seen a moment ago wrote about themselves. */
export function rememberPersonStatus(
  accountId: string,
  personId: string,
  status: PersonStatus,
): void {
  const seen = readPresenceObservation(accountId, personId);
  if (seen !== undefined) seenByPerson.set(toSeenKey(accountId, personId), { ...seen, status });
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

function isYetToCome(atMs: number | undefined, nowMs: number): atMs is number {
  return atMs !== undefined && atMs > nowMs;
}

function readStatusText({ status }: SeenPresence, nowMs: number): string | undefined {
  if (status === undefined || status.text.length === 0) return undefined;
  const { text, untilMs } = status;
  return untilMs === undefined || isYetToCome(untilMs, nowMs) ? text : undefined;
}

/** Whether someone may be in something that ends at a planned time. A call is not planned. */
export function hasBusyUntil(presence: PersonPresence | undefined): boolean {
  return presence === "meeting" || presence === "presenting" || presence === "busy";
}

/** Until when what someone is doing lasts, by the provider or else by their calendar. */
function findUntilMs(
  accountId: string,
  personId: string,
  { presence, untilMs }: SeenPresence,
  nowMs: number,
): number | undefined {
  if (isYetToCome(untilMs, nowMs)) return untilMs;
  return hasBusyUntil(presence) ? findBusyUntil(accountId, personId, nowMs) : undefined;
}

/** What to show about someone who was seen a moment ago. */
interface ShownPresence {
  readonly presence: PersonPresence;
  readonly awaySince: string | undefined;
  readonly until: string | undefined;
  readonly statusText: string | undefined;
}

/** Reads what to show about how someone was seen a moment ago, or nothing. */
export function readShownPresence(
  accountId: string,
  personId: string,
  clock: ChatClock,
): ShownPresence | undefined {
  const seen = readPresenceObservation(accountId, personId);
  if (seen === undefined) return undefined;
  const { presence, awaySinceMs } = seen;
  const untilMs = findUntilMs(accountId, personId, seen, clock.nowMs);
  const formatUntil = hasBusyUntil(presence) ? formatChatMessageTime : formatChatUntil;
  return {
    presence,
    awaySince: awaySinceMs === undefined ? undefined : formatChatSince(awaySinceMs, clock),
    until: untilMs === undefined ? undefined : formatUntil(untilMs, clock),
    statusText: readStatusText(seen, clock.nowMs),
  };
}

/** What was to show when someone was last seen, as text, to tell whether that changed since. */
export function describePersonPresence(accountId: string, personId: string): string {
  const seen = readPresenceObservation(accountId, personId);
  if (seen === undefined) return "";
  const untilMs = findUntilMs(accountId, personId, seen, seen.atMs);
  return JSON.stringify([seen.presence, untilMs ?? 0, readStatusText(seen, seen.atMs)]);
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
    .filter(([, seen]) => !isTooOld(seen))
    .map(([key, seen]) => `${key}\t${seen.presence}`)
    .join("\n");
}

/** Lists by account and person whose state differs between two texts of everyone's. */
export function listPresenceChanges(before: string, now: string): ReadonlyArray<string> {
  const known = new Set(before.split("\n"));
  const current = new Set(now.split("\n"));
  const changed = [...known, ...current].filter((line) => !known.has(line) || !current.has(line));
  return [...new Set(changed.map((line) => line.split("\t")[0] ?? ""))].filter(Boolean);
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
