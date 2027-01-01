import { isTeamsSignInComing } from "../adapters/teams/teamsSignInRenewal.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ClaimedOutboxRow } from "./outboxPolicy.ts";
import { tryAgainSoon } from "./quietTries.ts";
import { NEVER_CONNECTED, returnToQueue } from "./waitingForNetwork.ts";

/** Whether a message did not go out only because of the connection, or a sign-in being renewed. */
function canPassByItself({ accountId }: ClaimedOutboxRow, reason: string): boolean {
  if (reason === "error:signed_out") return isTeamsSignInComing(accountId);
  return reason === NEVER_CONNECTED;
}

/**
 * Queues a message again when it certainly did not go out and what kept it here can pass by itself.
 * Says whether its account cannot be reached for now, or it gets another try soon, or nothing when
 * the message stays as it is.
 */
export function queueAgain(
  store: StoreDb,
  row: ClaimedOutboxRow,
  failure: { readonly reason: string; readonly sendingStops: number },
): "unreached" | "soon" | undefined {
  if (!canPassByItself(row, failure.reason)) {
    return tryAgainSoon(store, row, failure.reason) ? "soon" : undefined;
  }
  returnToQueue(store, row, failure.sendingStops);
  return "unreached";
}
