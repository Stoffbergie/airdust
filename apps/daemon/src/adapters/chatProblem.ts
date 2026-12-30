import * as Schema from "effect/Schema";

import { KnownFailure } from "@airdust/shared/knownFailure";

import { isSlackApiError } from "./slack/slackHttp.ts";
import { isTeamsApiError } from "./teams/teamsHttp.ts";

/** Why Teams or Slack could not be read. `denied` means macOS withheld the Keychain entry. */
export type ChatProblemKind = "denied" | "signed_out" | "rate_limited" | "unreachable" | "refused";

/** Answers Slack gives once a sign-in no longer works. */
export const SLACK_SIGNED_OUT_CODES = new Set([
  "account_inactive",
  "invalid_auth",
  "not_authed",
  "token_expired",
  "token_revoked",
  "user_removed_from_team",
]);
/** Slack sends most of these with "200 OK" while it is down. */
export const SLACK_OUTAGE_CODES = new Set([
  "fatal_error",
  "http_408",
  "internal_error",
  "request_timeout",
  "service_unavailable",
]);
/** Stands in for a code when Slack answers with something that is neither a result nor an error. */
export const SLACK_UNREADABLE_CODE = "slack_api_error";
const DEFAULT_RETRY_AFTER_MS = 30_000;

/** Sorts a failed provider call into what it means for the person. */
export function classifyChatProblem(err: unknown): ChatProblemKind {
  if (isSlackApiError(err)) {
    if (SLACK_SIGNED_OUT_CODES.has(err.code)) return "signed_out";
    if (err.code === "ratelimited") return "rate_limited";
    const isOutage = err.code.startsWith("http_5") || SLACK_OUTAGE_CODES.has(err.code);
    return isOutage ? "unreachable" : "refused";
  }
  if (isTeamsApiError(err)) {
    if (err.status === 401) return "signed_out";
    if (err.status === 429) return "rate_limited";
    const isRefused = err.status >= 400 && err.status < 500 && err.status !== 408;
    return isRefused ? "refused" : "unreachable";
  }
  return "unreachable";
}

/** Whether the sign-in itself stopped working, and not just one Teams service refused it. */
export function isSignInGone(err: unknown): boolean {
  if (isTeamsApiError(err) && err.operation !== "sign-in") return false;
  return classifyChatProblem(err) === "signed_out";
}

/** Whether Teams said that there is no such person or thing, and did not just refuse. */
export function isNotFound(err: unknown): boolean {
  return isTeamsApiError(err) && err.status === 404;
}

/**
 * Whether Slack does not know a person or app, which it also says when asked in the wrong
 * workspace.
 */
export function isUnknownToSlack(err: unknown): boolean {
  return isSlackApiError(err) && (err.code === "user_not_found" || err.code === "bot_not_found");
}

/** Thrown when a file is not handed out, or there is no sign-in to ask for it with. */
export class FileRefusedError extends Schema.TaggedError<FileRefusedError>()("FileRefusedError", {
  message: Schema.String,
  /** False when only this address gave nothing, such as a picture nobody can make of the file. */
  isAccessGone: Schema.Boolean,
}) {}

/** Whether a file was not handed out. That goes for a copy of it too. */
export const isFileRefusedError = Schema.is(FileRefusedError);

/** Whether Teams or Slack answered at all, as opposed to a lost connection. */
export function didProviderAnswer(err: unknown): boolean {
  return isSlackApiError(err) || isTeamsApiError(err) || isFileRefusedError(err);
}

/** Whether a request got no answer because of the connection, and not because of what came back. */
export function isConnectionLost(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const { cause, name } = err;
  return (
    name === "TimeoutError" || (typeof cause === "object" && cause !== null && "code" in cause)
  );
}

/** How long the provider asked to be left alone. */
export function readRetryAfterMs(err: unknown): number {
  const asked = isSlackApiError(err) || isTeamsApiError(err) ? err.retryAfterMs : undefined;
  return asked ?? DEFAULT_RETRY_AFTER_MS;
}

/** Whether the answer of an app or the connection explains it, and not a fault of Airdust. */
export function isExplained(err: unknown): boolean {
  if (isSlackApiError(err) && err.code === SLACK_UNREADABLE_CODE) return false;
  return err instanceof KnownFailure || didProviderAnswer(err) || isConnectionLost(err);
}
