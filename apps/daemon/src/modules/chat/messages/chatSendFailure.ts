import { Schema } from "effect";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { StoreDb } from "../../../store/StoreDb.ts";
import type { OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import {
  classifyChatProblem,
  didProviderAnswer,
  isConnectionLost,
  readRetryAfterMs,
} from "../sync/chatProblem.ts";

/** A certificate Airdust does not trust, as on a company network that inspects secure connections. */
const UNTRUSTED_CERTIFICATE_CODES = new Set([
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_UNTRUSTED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

/**
 * Errors raised before a request is sent, so nothing can have been delivered. A certificate with
 * another name is what the sign-in page of a Wi-Fi network shows.
 */
const NEVER_CONNECTED_CODES = new Set([
  ...UNTRUSTED_CERTIFICATE_CODES,
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENOTFOUND",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** Errors that say the same while connecting, but can also end a request that was already sent. */
const NETWORK_LOST_CODES = new Set(["EHOSTUNREACH", "ENETDOWN", "ENETUNREACH"]);
const CONNECTING_CALLS = new Set<unknown>(["connect", "getaddrinfo"]);
const SQLITE_BUSY_OR_LOCKED = new Set([5, 6]);

/** Refuses a change while sending is off, also when it was turned off a moment ago. */
export function requireSendingOn(store: StoreDb): void {
  if (!store.allowSend) throw new KnownFailure("Sending was turned off.");
}

function readCause(err: unknown): unknown {
  return err instanceof Error ? err.cause : undefined;
}

/** Whether something did answer, with a certificate that other apps on this Mac may well trust. */
export function isCertificateUntrusted(err: unknown): boolean {
  const cause = readCause(err);
  if (typeof cause !== "object" || cause === null || !("code" in cause)) return false;
  return UNTRUSTED_CERTIFICATE_CODES.has(String(cause.code));
}

function wasNeverConnected(err: unknown): boolean {
  const cause = readCause(err);
  if (typeof cause !== "object" || cause === null || !("code" in cause)) return false;
  const code = String(cause.code);
  if (NEVER_CONNECTED_CODES.has(code)) return true;
  const isConnecting =
    cause instanceof AggregateError || ("syscall" in cause && CONNECTING_CALLS.has(cause.syscall));
  return NETWORK_LOST_CODES.has(code) && isConnecting;
}

/** Something went wrong before the request that would have changed anything. */
export class ChatUnsentError extends Schema.TaggedError<ChatUnsentError>()("ChatUnsentError", {
  cause: Schema.Unknown,
}) {}

/** Whether a change failed before it was sent. */
export const isChatUnsentError = Schema.is(ChatUnsentError);

/** Tells a message that certainly did not leave this Mac from one that may have arrived. */
export function classifyChatSendError(err: unknown): OutboxDeliveryOutcome {
  if (wasNeverConnected(err)) return { status: "failed", reason: "error:offline" };
  return { status: "uncertain", reason: err instanceof Error ? err.message : "send_failed" };
}

/** Teams is writing its sign-ins at this moment, so they can be read a little later. */
function isDatabaseBusy(err: unknown): boolean {
  if (!(err instanceof Error) || !("errcode" in err)) return false;
  return SQLITE_BUSY_OR_LOCKED.has(Number(err.errcode) & 0xff);
}

/** Sorts an error from before anything was sent. What can pass by itself waits for a connection. */
export function classifyUnsentError(err: unknown): OutboxDeliveryOutcome {
  const problem = classifyChatProblem(err);
  if (problem === "rate_limited") return classifyChatSendStatus(429, readRetryAfterMs(err));
  if (problem !== "unreachable") return { status: "failed", reason: `error:${problem}` };
  const isTemporary = didProviderAnswer(err) || isConnectionLost(err) || isDatabaseBusy(err);
  return { status: "failed", reason: isTemporary ? "error:offline" : "error:sign_in_failed" };
}

/** Sorts an HTTP error answer; only a server fault leaves open whether the message was stored. */
export function classifyChatSendStatus(
  status: number,
  retryAfterMs?: number,
): OutboxDeliveryOutcome {
  if (status === 429) return { status: "failed", reason: "error:rate_limited", retryAfterMs };
  if (status === 401) return { status: "failed", reason: "error:signed_out" };
  const reason = `http_${String(status)}`;
  if (status >= 400 && status < 500 && status !== 408) {
    return { status: "failed", reason: `error:${reason}` };
  }
  return { status: "uncertain", reason };
}
