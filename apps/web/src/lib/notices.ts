// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/knownFailure";

import {
  type DesktopSystemSettingsPane,
  isDesktopHost,
  openDesktopSystemSettings,
} from "./desktopHost.ts";
import { writeFeedback } from "./feedback/feedbackActions.ts";
import { tell } from "./headerNotices.ts";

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

interface FailureOptions {
  /** About something from before, so closing the window that is open now keeps it. */
  readonly outlivesWindow?: boolean;
}

/** Says what went wrong in the header of the page on screen, until the person closes it. */
export function showFailureNotice(
  { text, report, settings }: FailureNotice,
  id = text,
  { outlivesWindow = false }: FailureOptions = {},
): void {
  const options = { id, duration: Infinity, outlivesWindow };
  if (settings !== undefined && isDesktopHost()) {
    const onAction = () => void openDesktopSystemSettings(settings);
    tell(text, { ...options, action: { label: "Open System Settings", onAction } });
  } else if (report === undefined) tell(text, options);
  else tell(text, { ...options, isError: true, action: { label: "Report", onAction: report } });
}

/** Says in the header what went wrong, when it has no place of its own. */
export function showFailure(error: unknown, fallback: string): void {
  showFailureNotice(describeFailure(error, fallback));
}

/** Keeps the undo of a queued message on screen until the message goes out. */
export function undoTime(sendsAt: number | undefined): {
  readonly duration?: number;
  readonly isUntilSent?: boolean;
} {
  if (sendsAt === undefined) return {};
  return { duration: Math.max(1, sendsAt - Date.now()), isUntilSent: true };
}

/** Whether a message leaves without time to take it back. */
export function goesAtOnce(sendsAt: number | undefined): boolean {
  return sendsAt !== undefined && sendsAt <= Date.now();
}

/** Says that a message waits to go out, with a way back unless it goes at once. */
export function tellQueued(
  text: string,
  sendsAt: number | undefined,
  action: { readonly label: string; readonly onAction: () => unknown },
): void {
  if (goesAtOnce(sendsAt)) tell("Sending");
  else tell(text, { ...undoTime(sendsAt), action });
}
