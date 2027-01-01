// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatMembersView } from "@airdust/contracts";

interface ReadMembers {
  readonly channelId: string;
  readonly revision: number;
  /** Whether Teams or Slack had answered by then, or could not. */
  readonly hasAnswer: boolean;
  readonly view: ChatMembersView | null;
}

const ASK_AGAIN_EVERY_MS = 60_000;

/**
 * Reads who is in a conversation, and asks Teams or Slack for it when it opens and then every
 * minute while it is in sight, because what people are doing changes. Until they answered for the
 * first time `isAwaited` is true and nobody is listed.
 */
export function useChatMembers(channelId: string, revision: number) {
  const [read, setRead] = useState<ReadMembers | null>(null);
  const [answered, setAnswered] = useState({ channelId: "", count: 0 });

  useEffect(() => {
    let active = true;
    const ask = () =>
      callDaemonRpc("chat.openMembers", { channelId })
        .catch(() => undefined)
        .then(() => {
          if (active) setAnswered(({ count }) => ({ channelId, count: count + 1 }));
        });
    void ask();
    const timer = setInterval(() => {
      if (!document.hidden) void ask();
    }, ASK_AGAIN_EVERY_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [channelId]);

  const answerCount = answered.channelId === channelId ? answered.count : 0;
  useEffect(() => {
    let active = true;
    void callDaemonRpc<ChatMembersView | null>("chat.getMembers", { channelId })
      .then((view) => {
        if (active) setRead({ channelId, revision, hasAnswer: answerCount > 0, view });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [channelId, revision, answerCount]);

  const current = read?.channelId === channelId ? read : null;
  const view = current?.view;
  const isRead = view?.isRead === true;
  return {
    members: isRead ? view.members : undefined,
    total: view?.total ?? 0,
    isAwaited: !isRead && current?.hasAnswer !== true,
  };
}
