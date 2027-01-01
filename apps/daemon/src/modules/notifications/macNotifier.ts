// @effect-diagnostics nodeBuiltinImport:off
import type { NotificationsView } from "@airdust/contracts";

import { runMacHelper } from "../../mac/macHelper.ts";

export const NOTIFIER_TIMEOUT_MS = 15_000;
const ASK_TIMEOUT_MS = 60_000;

/** One notification. A newer one with the same id takes its place. */
export interface MacNote {
  readonly id: string;
  /**
   * The message it is about. Settling or marking as read leaves the item alone once it has moved
   * on.
   */
  readonly targetId?: string | undefined;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly body?: string | undefined;
  /** Changes what is shown without another sound or banner. */
  readonly isQuiet?: boolean | undefined;
  /** When it is too late to show it, if macOS did not take it before. */
  readonly untilMs?: number | undefined;
  /** What a click opens in Airdust. */
  readonly link: string;
  /** What can be done on the notification itself. Only a chat takes a reply. */
  readonly actions?: "chat" | "inbox" | "call" | undefined;
  /** What Answer opens, on a call. */
  readonly answerLink?: string | undefined;
  /** The chat, and the thread in it, that a reply goes to. */
  readonly channelId?: string | undefined;
  readonly parentId?: string | undefined;
}

/** Runs the notifier once, for one change. */
export function runNotifier<Result extends { readonly ok: boolean }>(command: {
  readonly flag: string;
  readonly payload: object;
  readonly timeoutMs: number;
  readonly cancelOnStop?: boolean;
}) {
  return runMacHelper<Result>(process.env["AIRDUST_NOTIFIER"], command);
}

/** Reads whether macOS lets Airdust notify. Only with `ask` can macOS put that to the person. */
export async function readNotificationAccess({
  ask,
}: {
  readonly ask: boolean;
}): Promise<NotificationsView["access"]> {
  const result = await runNotifier<{
    readonly ok: boolean;
    readonly access: NotificationsView["access"];
  }>({
    flag: ask ? "--ask" : "--status",
    payload: {},
    timeoutMs: ask ? ASK_TIMEOUT_MS : NOTIFIER_TIMEOUT_MS,
    cancelOnStop: true,
  });
  if ("access" in result) return result.access;
  return ask && result.error === "helper_timeout" ? "not_asked" : "unavailable";
}
