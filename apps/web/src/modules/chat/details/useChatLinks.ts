import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SharedLinkView } from "@airdust/contracts";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";

/**
 * The web addresses that were sent in a conversation, the latest first. None until they are read,
 * which happens again when the messages change.
 */
export function useChatLinks(
  channelId: string,
  messages: ReadonlyArray<ChatEntry>,
): ReadonlyArray<SharedLinkView> {
  const [read, setRead] = useState<{
    readonly channelId: string;
    readonly messages: ReadonlyArray<ChatEntry>;
    readonly links: ReadonlyArray<SharedLinkView>;
  }>();
  useEffect(() => {
    let isCurrent = true;
    void callDaemonRpc<ReadonlyArray<SharedLinkView>>("chat.getLinks", { channelId })
      .then((links) => {
        if (isCurrent) setRead({ channelId, messages, links });
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [channelId, messages]);
  return read?.channelId === channelId ? read.links : [];
}
