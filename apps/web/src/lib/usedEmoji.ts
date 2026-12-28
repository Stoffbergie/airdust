import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

interface UsedEmoji {
  readonly accountId: string;
  readonly emoji: ReadonlyArray<string>;
}

const NONE: ReadonlyArray<string> = [];

/** What the person used in their messages and reactions, most used first, once that is known. */
export function useUsedEmoji(accountId = ""): ReadonlyArray<string> | undefined {
  const [used, setUsed] = useState<UsedEmoji>();
  useEffect(() => {
    let isCurrent = true;
    void callDaemonRpc<ReadonlyArray<string>>("chat.listUsedEmoji", { accountId })
      .catch(() => NONE)
      .then((emoji) => {
        if (isCurrent) setUsed({ accountId, emoji });
      });
    return () => {
      isCurrent = false;
    };
  }, [accountId]);
  return used?.accountId === accountId ? used.emoji : undefined;
}
