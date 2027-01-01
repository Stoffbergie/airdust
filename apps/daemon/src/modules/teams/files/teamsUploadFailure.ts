import {
  classifyChatSendError,
  classifyChatSendStatus,
} from "../../chat/messages/chatSendFailure.ts";
import { classifyChatProblem, readRetryAfterMs } from "../../chat/sync/chatProblem.ts";
import type { OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import { isOneDriveError } from "./oneDrive.ts";

const ONEDRIVE_REASONS = {
  signed_out: "onedrive_signed_out",
  refused: "upload_refused",
  not_shared: "file_not_shared",
} as const;

/** Files go before the message that names them, so a failure here never leaves a message. */
export function describeUploadFailure(err: unknown): OutboxDeliveryOutcome {
  if (isOneDriveError(err)) {
    if (err.problem === "rate_limited") return classifyChatSendStatus(429, err.retryAfterMs);
    const isOutage = err.problem === "refused" && (err.status ?? 0) >= 500;
    if (isOutage) return { status: "failed", reason: "error:upload_failed" };
    return { status: "failed", reason: `error:${ONEDRIVE_REASONS[err.problem]}` };
  }
  const outcome = classifyChatSendError(err);
  if (outcome.status === "failed") return outcome;
  const problem = classifyChatProblem(err);
  if (problem === "rate_limited") return classifyChatSendStatus(429, readRetryAfterMs(err));
  return {
    status: "failed",
    reason: problem === "signed_out" ? "error:signed_out" : "error:upload_failed",
  };
}
