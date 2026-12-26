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

/**
 * Reads who is in a conversation, and asks Teams or Slack for it once a visit. Until they answered
 * for the first time `isAwaited` is true and nobody is listed.
 */
export function useChatMembers(channelId: string, revision: number) {
  const [read, setRead] = useState<ReadMembers | null>(null);
  const [answeredId, setAnsweredId] = useState("");

  useEffect(() => {
    let active = true;
    void callDaemonRpc("chat.openMembers", { channelId })
      .catch(() => undefined)
      .then(() => {
        if (active) setAnsweredId(channelId);
      });
    return () => {
      active = false;
    };
  }, [channelId]);

  const hasAnswer = answeredId === channelId;
  useEffect(() => {
    let active = true;
    void callDaemonRpc<ChatMembersView | null>("chat.getMembers", { channelId })
      .then((view) => {
        if (active) setRead({ channelId, revision, hasAnswer, view });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [channelId, revision, hasAnswer]);

  const current = read?.channelId === channelId ? read : null;
  const view = current?.view;
  const isRead = view?.isRead === true;
  return {
    members: isRead ? view.members : undefined,
    total: view?.total ?? 0,
    isAwaited: !isRead && current?.hasAnswer !== true,
  };
}
