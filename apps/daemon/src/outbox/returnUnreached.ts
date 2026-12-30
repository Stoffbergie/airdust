import { isTeamsSignInComing } from "../adapters/teams/teamsSignInRenewal.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ClaimedOutboxRow } from "./outboxPolicy.ts";
import { NEVER_CONNECTED, returnToQueue } from "./waitingForNetwork.ts";

/** Whether a message did not go out only because of the connection, or a sign-in being renewed. */
function canPassByItself({ accountId }: ClaimedOutboxRow, reason: string): boolean {
  if (reason === "error:signed_out") return isTeamsSignInComing(accountId);
  return reason === NEVER_CONNECTED;
}

/** Queues a message again when what kept it here can pass by itself, and returns whether it did. */
export function returnUnreached(
  store: StoreDb,
  row: ClaimedOutboxRow,
  failure: { readonly reason: string; readonly sendingStops: number },
): boolean {
  if (!canPassByItself(row, failure.reason)) return false;
  returnToQueue(store, row, failure.sendingStops);
  return true;
}
