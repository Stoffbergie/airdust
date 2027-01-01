// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { ChatPersonView, DirectMessageView } from "@airdust/contracts";

import { DAY_MS } from "../../../store/queryRows.ts";
import { isBotPersonKey } from "../../chat/store/messages/chatAuthorId.ts";
import {
  type ChatClock,
  formatChatMessageTime,
  formatChatSince,
  formatChatUntil,
} from "../../chat/store/messages/chatTimeLabels.ts";
import { findBusyUntil } from "../../people/store/peopleBusyTimes.ts";
import { toPersonKey } from "../../people/store/personPictures.ts";
import { readLastActivityMs } from "./peopleActivity.ts";

/** Whether the person on the other side of a one-to-one chat is there. */
export type PersonPresence = Exclude<DirectMessageView["presence"], "unknown">;

/** What someone wrote about themselves, empty when they wrote nothing. */
export interface PersonStatus {
  readonly text: string;
  readonly untilMs?: number | undefined;
}

/** What the provider says about whether someone is there. */
export interface SeenPerson {
  /** Out of office only when nothing says whether they are there meanwhile. */
  readonly presence: PersonPresence;
  /** When they were last active, if it says. */
  readonly lastActiveMs?: number | undefined;
  /** Set while they are out of office, with until when if it says. */
  readonly outOfOffice?: { readonly untilMs?: number | undefined } | undefined;
  /** Left out when it was not asked for. */
  readonly status?: PersonStatus | undefined;
}

interface SeenPresence extends Omit<SeenPerson, "lastActiveMs"> {
  /** What they would show if they were not out of office. */
  readonly meanwhile: PersonPresence;
  readonly atMs: number;
  /** When they were first seen like this. */
  readonly sinceMs: number;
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

/** Out of office shows in the dot, except when someone is busy, because that says more. */
function addOutOfOffice({ presence, outOfOffice }: SeenPerson): PersonPresence {
  if (outOfOffice === undefined) return presence;
  if (presence === "online") return "outOfOfficeOnline";
  return isAway(presence) ? "outOfOffice" : presence;
}

/** Goes by when they were seen leaving. Someone who was away already may have left at any time. */
function findSeenLeavingMs(before: SeenPresence | undefined): number | undefined {
  if (before === undefined || isTooOld(before)) return undefined;
  return isAway(before.meanwhile) ? before.awaySinceMs : Date.now();
}

function findStateSinceMs(before: SeenPresence | undefined, presence: PersonPresence): number {
  const isSame = before !== undefined && !isTooOld(before) && before.presence === presence;
  return isSame ? before.sinceMs : Date.now();
}

/**
 * Remembers how someone was seen just now, in whichever chat that was, and since when they are
 * away: when the provider says they were last active, unless that is yet to come, or else when they
 * were seen leaving. What they wrote stays as it was when nobody asked for it.
 */
export function rememberPersonPresence(
  accountId: string,
  personId: string,
  person: SeenPerson,
): void {
  const { presence, lastActiveMs, outOfOffice, status } = person;
  const key = toSeenKey(accountId, personId);
  const before = seenByPerson.get(key);
  const isKnown = lastActiveMs !== undefined && lastActiveMs <= Date.now();
  const leftMs = isKnown ? lastActiveMs : findSeenLeavingMs(before);
  const awaySinceMs = isAway(presence) ? leftMs : undefined;
  const shown = addOutOfOffice(person);
  seenByPerson.set(key, {
    presence: shown,
    sinceMs: findStateSinceMs(before, shown),
    meanwhile: presence,
    atMs: Date.now(),
    awaySinceMs,
    outOfOffice,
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

/** Until when what someone is doing lasts, by their calendar. */
function findUntilMs(
  accountId: string,
  personId: string,
  { presence }: SeenPresence,
  nowMs: number,
): number | undefined {
  return hasBusyUntil(presence) ? findBusyUntil(accountId, personId, nowMs) : undefined;
}

/** What to show about someone who was seen a moment ago. */
interface ShownPresence {
  readonly presence: PersonPresence;
  readonly presenceSinceMs: number;
  readonly awaySince: string | undefined;
  readonly until: string | undefined;
  readonly outOfOffice: ChatPersonView["outOfOffice"];
  readonly statusText: string | undefined;
}

/**
 * Someone who wrote or reacted was there, whatever the provider says about when they last were.
 * Without a time of the provider only the last day counts: after that they were likely there
 * since.
 */
function findAwaySince(
  db: DatabaseSync,
  accountId: string,
  personId: string,
  { meanwhile, awaySinceMs }: SeenPresence,
): number | undefined {
  if (!isAway(meanwhile)) return undefined;
  const activityMs = readLastActivityMs(db, accountId, personId) ?? 0;
  if (awaySinceMs !== undefined) return Math.max(awaySinceMs, activityMs);
  return Date.now() - activityMs < DAY_MS ? activityMs : undefined;
}

function describeOutOfOffice(
  { outOfOffice, meanwhile }: SeenPresence,
  clock: ChatClock,
): ShownPresence["outOfOffice"] {
  if (outOfOffice === undefined) return undefined;
  const { untilMs } = outOfOffice;
  return {
    until: isYetToCome(untilMs, clock.nowMs) ? formatChatUntil(untilMs, clock) : undefined,
    meanwhile: meanwhile === "outOfOffice" ? "unknown" : meanwhile,
  };
}

/** Reads what to show about how someone was seen a moment ago, or nothing. */
export function readShownPresence(
  db: DatabaseSync,
  accountId: string,
  personId: string,
  clock: ChatClock,
): ShownPresence | undefined {
  const seen = readPresenceObservation(accountId, personId);
  if (seen === undefined) return undefined;
  const { presence } = seen;
  const awaySinceMs = findAwaySince(db, accountId, personId, seen);
  const untilMs = findUntilMs(accountId, personId, seen, clock.nowMs);
  return {
    presence,
    presenceSinceMs: seen.sinceMs,
    awaySince: awaySinceMs === undefined ? undefined : formatChatSince(awaySinceMs, clock),
    until: untilMs === undefined ? undefined : formatChatMessageTime(untilMs, clock),
    outOfOffice: describeOutOfOffice(seen, clock),
    statusText: readStatusText(seen, clock.nowMs),
  };
}

/** What was to show when someone was last seen, as text, to tell whether that changed since. */
export function describePersonPresence(accountId: string, personId: string): string {
  const seen = readPresenceObservation(accountId, personId);
  if (seen === undefined) return "";
  const untilMs = findUntilMs(accountId, personId, seen, seen.atMs);
  const { presence, meanwhile, outOfOffice } = seen;
  const status = readStatusText(seen, seen.atMs);
  return JSON.stringify([presence, meanwhile, outOfOffice, untilMs ?? 0, status]);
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
