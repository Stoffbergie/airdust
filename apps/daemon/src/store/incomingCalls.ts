import type { DatabaseSync } from "node:sqlite";

import type { IncomingCallView } from "@airdust/contracts";
import { nameCallSignIn } from "@airdust/shared/accountKey";

import { readPersonPictureUrl, toPersonKey } from "./personPictures.ts";
import { sqlGet } from "./queryRows.ts";

/** How long someone waits before a call that just started counts as missed. */
const RINGS_FOR_MS = 60_000;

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

/** Lives in memory only: after a restart no call of before still rings. */
const startedCalls = new Map<string, StartedCall>();

export function rememberStartedCall(call: StartedCall): void {
  startedCalls.set(call.id, call);
}

/** Forgets a call that ended, or that the person is in already. */
export function forgetStartedCall(callId: string): void {
  startedCalls.delete(callId);
}

function toIncomingCall(db: DatabaseSync, call: StartedCall): IncomingCallView | undefined {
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
  return {
    id: call.id,
    source: row.source,
    callerName: row.caller || row.place,
    avatarUrl: readPersonPictureUrl(db, call.accountId, call.callerId),
    url: call.url,
    signIn: nameCallSignIn({ id: call.accountId, source: row.source, address: row.address }),
    ringsUntil: call.startedAtMs + RINGS_FOR_MS,
  };
}

/** Lists the calls that ring right now, the newest first. */
export function listIncomingCalls(
  db: DatabaseSync,
  nowMs: number,
): ReadonlyArray<IncomingCallView> {
  for (const call of startedCalls.values()) {
    if (call.startedAtMs + RINGS_FOR_MS <= nowMs) startedCalls.delete(call.id);
  }
  return [...startedCalls.values()]
    .toSorted((a, b) => b.startedAtMs - a.startedAtMs)
    .flatMap((call) => toIncomingCall(db, call) ?? []);
}
