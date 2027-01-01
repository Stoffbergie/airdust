import { findChatAppOf } from "../adapters/appModules.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "./outboxPolicy.ts";
import { tryAgainAfterLimit, tryAgainSoon } from "./quietTries.ts";
import { NEVER_CONNECTED, returnToQueue } from "./waitingForNetwork.ts";

const LIMIT_PAUSE_MS = 30_000;

type FailedOutcome = Extract<OutboxDeliveryOutcome, { readonly status: "failed" }>;

/** How long an app wants to get nothing more from an account, when it got too much at once. */
export function readLimitMs({ reason, retryAfterMs }: FailedOutcome): number | undefined {
  return reason === "error:rate_limited" ? (retryAfterMs ?? LIMIT_PAUSE_MS) : undefined;
}

/** Whether an account cannot be used only until its sign-in is renewed. */
export function isSignInComing(accountId: string): boolean {
  return findChatAppOf(accountId)?.signIn.isComing?.(accountId) ?? false;
}

/** Whether a message did not go out only because of the connection, or a sign-in being renewed. */
function canPassByItself({ accountId }: ClaimedOutboxRow, reason: string): boolean {
  if (reason === "error:signed_out") return isSignInComing(accountId);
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
  failure: FailedOutcome & { readonly sendingStops: number },
): "unreached" | "soon" | undefined {
  const waitMs = readLimitMs(failure);
  if (waitMs !== undefined) {
    const { sendingStops } = failure;
    return tryAgainAfterLimit(store, row, { waitMs, sendingStops }) ? "soon" : undefined;
  }
  if (!canPassByItself(row, failure.reason)) {
    return tryAgainSoon(store, row, failure) ? "soon" : undefined;
  }
  returnToQueue(store, row, failure.sendingStops);
  return "unreached";
}
