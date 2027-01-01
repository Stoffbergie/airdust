import {
  classifyChatSendError,
  classifyChatSendStatus,
} from "../../chat/messages/chatSendFailure.ts";
import type { OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import {
  isSlackApiError,
  SLACK_OUTAGE_CODES,
  SLACK_SIGNED_OUT_CODES,
  SLACK_UNREADABLE_CODE,
} from "../slackApiError.ts";

const HTTP_CODE_RE = /^http_(\d+)$/;

/** Slack may have stored the message when it answers with an outage or without a reason. */
export function classifySlackSendCode(slackCode: string): OutboxDeliveryOutcome {
  if (slackCode.length === 0 || SLACK_OUTAGE_CODES.has(slackCode)) {
    return { status: "uncertain", reason: slackCode || SLACK_UNREADABLE_CODE };
  }
  if (SLACK_SIGNED_OUT_CODES.has(slackCode)) {
    return { status: "failed", reason: "error:signed_out" };
  }
  const code = slackCode === "ratelimited" ? "rate_limited" : slackCode;
  return { status: "failed", reason: `error:${code}` };
}

/** Tells what became of a message when the request that shows it to others ended in an error. */
export function classifySlackSendError(error: unknown): OutboxDeliveryOutcome {
  if (!isSlackApiError(error)) return classifyChatSendError(error);
  const status = HTTP_CODE_RE.exec(error.code)?.[1];
  if (status !== undefined) {
    return classifyChatSendStatus(Number(status), error.retryAfterMs);
  }
  if (error.code === "ratelimited") return classifyChatSendStatus(429, error.retryAfterMs);
  return classifySlackSendCode(error.code === SLACK_UNREADABLE_CODE ? "" : error.code);
}
