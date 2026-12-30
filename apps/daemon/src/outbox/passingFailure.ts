import { isTeamsSignInComing } from "../adapters/teams/teamsSignInRenewal.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "./outboxPolicy.ts";
import { NEVER_CONNECTED, returnToQueue } from "./waitingForNetwork.ts";

/** Whether a message did not go out only because of the connection, or a sign-in being renewed. */
function canPassByItself({ accountId }: ClaimedOutboxRow, reason: string): boolean {
  if (reason === "error:signed_out") return isTeamsSignInComing(accountId);
  return reason === NEVER_CONNECTED;
}

/** Puts a message back in the queue when what stopped it passes by itself, and says whether it did. */
export function returnWhenPassing(
  store: StoreDb,
  row: ClaimedOutboxRow,
  {
    outcome,
    sendingStops,
  }: { readonly outcome: OutboxDeliveryOutcome; readonly sendingStops: number },
): boolean {
  if (outcome.status !== "failed" || !canPassByItself(row, outcome.reason)) return false;
  returnToQueue(store, row, sendingStops);
  return true;
}
