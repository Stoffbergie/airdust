import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";

/**
 * Has files looked up that were stored before Airdust kept where they are. Starts at the newest one
 * shown, and goes on to the next once that one is there. While its message is not reached yet it
 * asks again at every `revision`. `onFound` hears of each one that is there. One that fails is left
 * for the next visit.
 */
export function useOlderFiles(
  channelId: string,
  messages: ReadonlyArray<Pick<ChatEntry, "id" | "attachments">>,
  revision: number,
  onFound?: () => void,
): void {
  const messageId = messages.findLast((msg) =>
    msg.attachments.some((file) => file.isPlaceMissing === true),
  )?.id;
  const [ask, setAsk] = useState({ revision });
  const [unreachedAsk, setUnreachedAsk] = useState<typeof ask | undefined>();
  if (unreachedAsk === ask && ask.revision !== revision) setAsk({ revision });
  useEffect(() => {
    if (messageId === undefined) return;
    let active = true;
    callDaemonRpc<{ readonly isReached: boolean }>("chat.readOlderFiles", {
      channelId,
      messageId,
    }).then(
      ({ isReached }) => {
        if (!active) return;
        if (isReached) onFound?.();
        else setUnreachedAsk(ask);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [channelId, messageId, ask, onFound]);
}
