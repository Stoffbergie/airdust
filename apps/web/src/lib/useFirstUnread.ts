// @effect-diagnostics globalDate:off
import { useState } from "react";

import type { ChatEntry } from "./workspaceTypes.ts";

/**
 * The message a reader should start at: the first one of somebody else after what was read. It
 * stays the same for the whole visit. Messages that come in meanwhile were seen arriving, so they
 * do not count. Absent while it may be further back than what is loaded.
 */
export function useFirstUnread(options: {
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly hasOlderMessages: boolean;
  readonly readUpToMs: number | undefined;
}): ChatEntry | undefined {
  const { messages, hasOlderMessages, readUpToMs } = options;
  const [visit] = useState(() => ({
    readUpToMs,
    startedAtMs: Math.max(Date.now(), messages.at(-1)?.createdAt ?? 0),
  }));
  const fromMs = visit.readUpToMs;
  if (fromMs === undefined) return undefined;
  const isAfterRead = (msg: ChatEntry) => msg.createdAt > fromMs;
  const [oldest] = messages;
  if (hasOlderMessages && oldest !== undefined && isAfterRead(oldest)) return undefined;
  return messages.find(
    (msg) => !msg.isSelf && isAfterRead(msg) && msg.createdAt <= visit.startedAtMs,
  );
}
