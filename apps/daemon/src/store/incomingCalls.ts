import type { DatabaseSync } from "node:sqlite";

import type { IncomingCallView } from "@airdust/contracts";
import { nameCallSignIn } from "@airdust/shared/accountKey";

import { readPersonPictureUrl, toPersonKey } from "./personPictures.ts";
import { sqlGet } from "./queryRows.ts";

/** How long someone waits before a call that just started counts as missed. */
const RINGS_FOR_MS = 60_000;
/** A call nobody told the end of is not kept for longer. */
const FORGET_AFTER_MS = 24 * 3_600_000;

/** A call someone else started, as its provider told it. */
interface StartedCall {
  readonly id: string;
  readonly accountId: string;
  readonly containerId: string;
  readonly callerId: string;
  /** Asked by name. Without that, only a call in a direct message is meant for the person. */
  readonly isInvited: boolean;
  readonly startedAtMs: number;
  readonly url: string;
}

interface KnownCall extends StartedCall {
  /** When it started, or when the person was asked into one that already went on. */
  readonly ringsFromMs: number;
}

/** Lives in memory only: after a restart no call of before still rings. */
const knownCalls = new Map<string, KnownCall>();

/** Remembers a call for as long as it goes on. Returns whether something about it is new. */
export function rememberStartedCall(call: StartedCall, nowMs: number): boolean {
  const before = knownCalls.get(call.id);
  const isAskedNow = before !== undefined && call.isInvited && !before.isInvited;
  const ringsFromMs = isAskedNow ? nowMs : (before?.ringsFromMs ?? call.startedAtMs);
  knownCalls.set(call.id, { ...call, ringsFromMs });
  return before?.isInvited !== call.isInvited;
}

/** Forgets a call that no longer waits for the person. Returns whether it was known. */
export function forgetStartedCall(callId: string): boolean {
  return knownCalls.delete(callId);
}

function isRinging(call: KnownCall, nowMs: number): boolean {
  return nowMs < call.ringsFromMs + RINGS_FOR_MS;
}

/** Says whether a call in a conversation rings, or goes on without the person. */
export function readCallState(containerId: string, nowMs: number): "rings" | "goes-on" | undefined {
  const calls = [...knownCalls.values()].filter((call) => call.containerId === containerId);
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
    source: row.source,
    callerName: row.caller || unnamed,
    avatarUrl: readPersonPictureUrl(db, call.accountId, call.callerId),
    url: call.url,
    signIn: nameCallSignIn({ id: call.accountId, source: row.source, address: row.address }),
    ringsUntil: call.ringsFromMs + RINGS_FOR_MS,
  };
}

/** Lists the calls that ring right now, the newest first. */
export function listIncomingCalls(
  db: DatabaseSync,
  nowMs: number,
): ReadonlyArray<IncomingCallView> {
  for (const call of knownCalls.values()) {
    if (call.startedAtMs + FORGET_AFTER_MS <= nowMs) knownCalls.delete(call.id);
  }
  return [...knownCalls.values()]
    .filter((call) => isRinging(call, nowMs))
    .toSorted((a, b) => b.ringsFromMs - a.ringsFromMs)
    .flatMap((call) => toIncomingCall(db, call) ?? []);
}
