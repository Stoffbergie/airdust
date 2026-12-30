// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";

import { KnownFailure } from "@airdust/shared/knownFailure";

import {
  type DesktopSystemSettingsPane,
  isDesktopHost,
  openDesktopSystemSettings,
} from "./desktopHost.ts";
import { writeFeedback } from "./feedback/feedbackActions.ts";

/** What is said beside a title that already tells what did not happen. */
export const UNFORESEEN = "Airdust did not expect this";

/** What to say about a failure, with a way to report it when Airdust did not foresee it. */
export interface FailureNotice {
  readonly text: string;
  readonly report?: (() => void) | undefined;
  /** The page of System Settings where the person can allow it. */
  readonly settings?: DesktopSystemSettingsPane | undefined;
}

/**
 * Puts a failure in words. One that was foreseen says itself what to do. Any other is a fault of
 * Airdust, told in the words of `fallback`. The report starts with `reportText`, or else with what
 * Airdust said, so neither ever holds names or what somebody wrote.
 */
export function describeFailure(
  error: unknown,
  fallback: string,
  reportText = `Airdust said “${fallback}”.`,
): FailureNotice {
  if (error instanceof KnownFailure) return { text: error.message };
  return { text: fallback, report: () => void writeFeedback(reportText) };
}

/**
 * Shows what went wrong along the bottom of the window, until the person closes it. An earlier line
 * with the same id goes first, as its button would stay otherwise.
 */
export function showFailureNotice({ text, report, settings }: FailureNotice, id = text): void {
  const options = { id, duration: Infinity };
  toast.dismiss(id);
  if (settings !== undefined && isDesktopHost()) {
    const onAction = () => void openDesktopSystemSettings(settings);
    toast.warning(text, { ...options, action: { label: "Open System Settings", onAction } });
  } else if (report === undefined) toast.warning(text, options);
  else toast.error(text, { ...options, action: { label: "Report", onAction: report } });
}

/** Says along the bottom of the window what went wrong, when it has no place of its own. */
export function showFailure(error: unknown, fallback: string): void {
  showFailureNotice(describeFailure(error, fallback));
}

/** Keeps the undo of a queued message on screen until the message goes out. */
export function undoTime(sendsAt: number | undefined): { readonly duration?: number } {
  return sendsAt === undefined ? {} : { duration: Math.max(1, sendsAt - Date.now()) };
}
