// @effect-diagnostics globalTimers:off
import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { whileWindowIsUsed } from "../../../window/whileWindowIsUsed.ts";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";

/** Somebody who only passes through a chat asks for nothing. */
const SETTLE_MS = 1000;
const FIRST_PAUSE_MS = 4000;
const LONGEST_PAUSE_MS = 60_000;

/** Asks again and again, with longer and longer pauses, until it is stopped or no mark can change. */
function keepAsking(channelId: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isOver = false;
  const isWorthAsking = async () => {
    try {
      const { canChange } = await callDaemonRpc<{ readonly canChange: boolean }>("chat.askSeen", {
        channelId,
      });
      return canChange;
    } catch {
      return true;
    }
  };
  const ask = async (pauseMs: number) => {
    const goesOn = await isWorthAsking();
    if (isOver || !goesOn) return;
    timer = setTimeout(() => void ask(Math.min(pauseMs * 2, LONGEST_PAUSE_MS)), pauseMs);
  };
  timer = setTimeout(() => void ask(FIRST_PAUSE_MS), SETTLE_MS);
  return () => {
    isOver = true;
    clearTimeout(timer);
  };
}

/**
 * Asks whether the others saw what was written, while the chat is in sight and not everybody has.
 * Often right after a message, when people tend to look, and once a minute later on.
 */
export function useAskSeen(channelId: string, messages: ReadonlyArray<ChatEntry>): void {
  const newest = messages.findLast(({ isSelf, delivery }) => isSelf && delivery === undefined);
  const isSeenByAll = newest?.seen?.others.length === 0;
  const newestId = isSeenByAll ? undefined : newest?.id;
  useEffect(
    () => (newestId === undefined ? undefined : whileWindowIsUsed(() => keepAsking(channelId))),
    [channelId, newestId],
  );
}
