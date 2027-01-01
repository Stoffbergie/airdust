import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { OutboxDeliveryOutcome } from "../outboxPolicy.ts";

export const refuse = (reason: string): OutboxDeliveryOutcome => ({
  status: "failed",
  reason: `error:${reason}`,
});

const CLEAR_CALENDAR_REFUSALS = new Set([
  "calendar_permission_denied",
  "calendar_access_not_asked",
  "calendar_not_writable",
  "calendar_not_answerable",
  "event_not_found",
  "eventkit_save_failed",
  "helper_missing",
  "helper_spawn_failed",
]);

const describeError = (error: unknown): string =>
  error instanceof Error && typeof error.cause === "string" ? error.cause : "";

/** Whether Apple Calendar said no, or Airdust foresaw a problem before it asked. */
function isClearRefusal(error: unknown): boolean {
  const cause = describeError(error);
  return cause === "" ? error instanceof KnownFailure : CLEAR_CALENDAR_REFUSALS.has(cause);
}

export const describeCalendarError = (error: unknown): OutboxDeliveryOutcome =>
  isClearRefusal(error) ? refuse("calendar") : { status: "uncertain", reason: "error:calendar" };
