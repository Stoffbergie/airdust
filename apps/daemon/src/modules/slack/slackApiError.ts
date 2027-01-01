import * as Schema from "effect/Schema";

import type { ChatAppError, ChatAppProblem, ChatProblemKind } from "../chat/sync/chatProblem.ts";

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

function classifySlackCode(code: string): ChatProblemKind {
  if (SLACK_SIGNED_OUT_CODES.has(code)) return "signed_out";
  if (code === "ratelimited") return "rate_limited";
  const isOutage = code.startsWith("http_5") || SLACK_OUTAGE_CODES.has(code);
  return isOutage ? "unreachable" : "refused";
}

function describeSlackCode(code: string): ChatAppProblem {
  return {
    kind: classifySlackCode(code),
    isPersonUnknown: code === "user_not_found" || code === "bot_not_found",
    isTooOldToChange: code === "edit_window_closed",
    isUnreadable: code === SLACK_UNREADABLE_CODE,
  };
}

/** Typed Slack Web API error carrying the machine-readable Slack `error` code. */
export class SlackApiError
  extends Schema.TaggedError<SlackApiError>()("SlackApiError", {
    method: Schema.String,
    code: Schema.String,
    retryAfterMs: Schema.optional(Schema.Number),
  })
  implements ChatAppError
{
  override get message(): string {
    return `Slack ${this.method} failed (${this.code}).`;
  }

  get appProblem(): ChatAppProblem {
    return describeSlackCode(this.code);
  }
}

/** Hoisted schema guard for `SlackApiError`. */
export const isSlackApiError = Schema.is(SlackApiError);
