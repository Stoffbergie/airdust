// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";

import { KnownFailure } from "@airdust/shared/knownFailure";

import { writeFeedback } from "./feedback/feedbackActions.ts";

/**
 * Says what went wrong, until the person closes it. A failure that was foreseen says itself what to
 * do. Any other is a fault of Airdust, told in the words of `fallback` and with a way to report it.
 * `fallback` ends up in the report, so it never holds names or what somebody wrote.
 */
export function showFailure(error: unknown, fallback: string): void {
  if (error instanceof KnownFailure) {
    toast.warning(error.message, { id: error.message, duration: Infinity });
    return;
  }
  const report = () => void writeFeedback(`Airdust said “${fallback}”.`);
  toast.error(fallback, {
    id: fallback,
    duration: Infinity,
    action: { label: "Report", onAction: report },
  });
}

/** Keeps the undo of a queued message on screen until the message goes out. */
export function undoTime(sendsAt: number | undefined): { readonly duration?: number } {
  return sendsAt === undefined ? {} : { duration: Math.max(1, sendsAt - Date.now()) };
}
