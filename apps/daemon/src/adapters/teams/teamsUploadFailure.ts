import type { OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import { classifyChatProblem } from "../chatProblem.ts";
import { classifyChatSendError } from "../chatSendFailure.ts";
import { isOneDriveError } from "./oneDrive.ts";

const ONEDRIVE_REASONS = {
  signed_out: "onedrive_signed_out",
  rate_limited: "rate_limited",
  refused: "upload_refused",
  not_shared: "file_not_shared",
} as const;

/** Files go before the message that names them, so a failure here never leaves a message. */
export function describeUploadFailure(err: unknown): OutboxDeliveryOutcome {
  if (isOneDriveError(err)) {
    const isOutage = err.problem === "refused" && (err.status ?? 0) >= 500;
    if (isOutage) return { status: "failed", reason: "error:upload_failed" };
    return { status: "failed", reason: `error:${ONEDRIVE_REASONS[err.problem]}` };
  }
  const outcome = classifyChatSendError(err);
  if (outcome.status === "failed") return outcome;
  const problem = classifyChatProblem(err);
  const isAboutAccount = problem === "signed_out" || problem === "rate_limited";
  return { status: "failed", reason: `error:${isAboutAccount ? problem : "upload_failed"}` };
}
