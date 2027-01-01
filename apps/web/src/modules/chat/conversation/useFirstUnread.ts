// @effect-diagnostics globalDate:off
import { useState } from "react";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";

/** Where the unread messages start, and when the person last looked before this visit. */
export interface UnreadStart {
  readonly messageId: string;
  readonly lastLooked: string | undefined;
}

/**
 * The message a reader should start at: the first one of somebody else after what was read. It
 * stays the same for the whole visit. Messages that come in meanwhile were seen arriving, so they
 * do not count. Absent while it may be further back than what is loaded.
 */
export function useFirstUnread(options: {
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly hasOlderMessages: boolean;
  readonly readUpToMs: number | undefined;
  readonly lastLooked: string | undefined;
}): UnreadStart | undefined {
  const { messages, hasOlderMessages, readUpToMs, lastLooked } = options;
  const [visit] = useState(() => ({
    readUpToMs,
    lastLooked,
    startedAtMs: Math.max(Date.now(), messages.at(-1)?.createdAt ?? 0),
  }));
  const fromMs = visit.readUpToMs;
  if (fromMs === undefined) return undefined;
  const isAfterRead = (msg: ChatEntry) => msg.createdAt > fromMs;
  const [oldest] = messages;
  if (hasOlderMessages && oldest !== undefined && isAfterRead(oldest)) return undefined;
  const firstUnread = messages.find(
    (msg) => !msg.isSelf && isAfterRead(msg) && msg.createdAt <= visit.startedAtMs,
  );
  if (firstUnread === undefined) return undefined;
  return { messageId: firstUnread.id, lastLooked: visit.lastLooked };
}
