import type { DatabaseSync } from "node:sqlite";

import type { IncomingCallView } from "@airdust/contracts";
import { nameCallSignIn } from "@airdust/shared/accounts/accountKey";

import { sqlGet } from "../../../store/queryRows.ts";
import { readPersonPictureUrl, toPersonKey } from "../../people/store/personPictures.ts";

/** How long someone waits before a call that just started counts as missed. */
const RINGS_FOR_MS = 60_000;
/** A call nobody told the end of is not kept for longer. */
const FORGET_AFTER_MS = 24 * 3_600_000;
/** How long ago a call can have been and still be told as missed. */
export const MISSED_FOR_MS = 12 * 3_600_000;

/** A call someone else started, as its provider told it. */
interface StartedCall {
  readonly id: string;
  readonly accountId: string;
  readonly containerId: string;
  readonly callerId: string;
  /** Asked by name. Without that, only a call in a direct message is meant for the person. */
  readonly isInvited: boolean;
  readonly startedAtMs: number;
  readonly isOver: boolean;
  readonly url: string;
}

interface KnownCall extends StartedCall {
  /** When it started, or when the person was asked into one that already went on. */
  readonly ringsFromMs: number;
}

/** Lives in memory only: after a restart no call of before still rings. */
const knownCalls = new Map<string, KnownCall>();
const silencedCalls = new Set<string>();
const callMessageIds = new Set<string>();

/** Remembers that a message only says that there is a call. */
export function noteCallMessage(messageId: string): void {
  callMessageIds.add(messageId);
}

export function isCallMessage(messageId: string): boolean {
  return callMessageIds.has(messageId);
}

function isForgotten({ startedAtMs }: StartedCall, nowMs: number): boolean {
  return startedAtMs + FORGET_AFTER_MS <= nowMs;
}

/** Remembers a call the person is not in. Returns whether something about it is new. */
export function rememberStartedCall(call: StartedCall, nowMs: number): boolean {
  if (isForgotten(call, nowMs)) return false;
  const before = knownCalls.get(call.id);
  const isAskedNow = before !== undefined && call.isInvited && !before.isInvited;
  const ringsFromMs = isAskedNow ? nowMs : (before?.ringsFromMs ?? call.startedAtMs);
  if (isAskedNow) silencedCalls.delete(call.id);
  knownCalls.set(call.id, { ...call, ringsFromMs });
  return before?.isInvited !== call.isInvited || before.isOver !== call.isOver;
}

/** Stops a call from ringing in Airdust, until the person is asked into it again. */
export function silenceCall(callId: string): void {
  silencedCalls.add(callId);
}

/** Whether a call was answered or declined. */
export function wasSilenced(callId: string): boolean {
  return silencedCalls.has(callId);
}

/** Forgets a call the person answered or declined. Returns whether it was known. */
export function forgetStartedCall(callId: string): boolean {
  silenceCall(callId);
  return knownCalls.delete(callId);
}

function isRinging({ isOver, ringsFromMs }: KnownCall, nowMs: number): boolean {
  return !isOver && nowMs < ringsFromMs + RINGS_FOR_MS;
}

/** Says whether a call in a conversation rings, or goes on without the person. */
export function readCallState(containerId: string, nowMs: number): "rings" | "goes-on" | undefined {
  const calls = [...knownCalls.values()].filter(
    (call) => call.containerId === containerId && !call.isOver,
  );
  if (calls.length === 0) return undefined;
  return calls.some((call) => isRinging(call, nowMs)) ? "rings" : "goes-on";
}

function toIncomingCall(db: DatabaseSync, call: KnownCall): IncomingCallView | undefined {
  const row = sqlGet<{
    readonly source: "teams" | "slack";
    readonly address: string;
    readonly kind: "channel" | "dm";
    readonly place: string;
    readonly caller: string | null;
  }>(
    db,
    `SELECT c.source, a.address, c.kind, c.name AS place,
            (SELECT name FROM chat_people WHERE account_id = c.account_id AND person_key = ?2) AS caller
     FROM containers c JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     WHERE c.id = ?1`,
    call.containerId,
    toPersonKey(call.callerId),
  );
  if (row === undefined || (row.kind === "channel" && !call.isInvited)) return undefined;
  const unnamed = row.kind === "channel" ? `Someone in ${row.place}` : row.place;
  return {
    id: call.id,
    channelId: call.containerId,
    source: row.source,
    callerName: row.caller || unnamed,
    avatarUrl: readPersonPictureUrl(db, call.accountId, call.callerId),
    url: call.url,
    signIn: nameCallSignIn({ id: call.accountId, source: row.source, address: row.address }),
    ringsUntil: call.ringsFromMs + RINGS_FOR_MS,
  };
}

function listCalls(
  db: DatabaseSync,
  isWanted: (call: KnownCall) => boolean,
): ReadonlyArray<IncomingCallView> {
  return [...knownCalls.values()]
    .filter((call) => !silencedCalls.has(call.id) && isWanted(call))
    .toSorted((a, b) => b.ringsFromMs - a.ringsFromMs)
    .flatMap((call) => toIncomingCall(db, call) ?? []);
}

/** Lists the calls that ring right now, the newest first. */
export function listIncomingCalls(
  db: DatabaseSync,
  nowMs: number,
): ReadonlyArray<IncomingCallView> {
  for (const call of knownCalls.values()) {
    if (isForgotten(call, nowMs)) knownCalls.delete(call.id);
  }
  return listCalls(db, (call) => isRinging(call, nowMs));
}

/** Lists the calls of the last hours that the person was not in, the newest first. */
export function listMissedCalls(db: DatabaseSync, nowMs: number): ReadonlyArray<IncomingCallView> {
  const sinceMs = nowMs - MISSED_FOR_MS;
  return listCalls(db, (call) => !isRinging(call, nowMs) && call.ringsFromMs > sinceMs);
}
