import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

const NONE: ReadonlyArray<string> = [];

/** What the person used in their messages and reactions, most used first, once that is known. */
export function useUsedEmoji(accountId = ""): ReadonlyArray<string> | undefined {
  const [used, setUsed] = useState<ReadonlyArray<string>>();
  useEffect(() => {
    let isCurrent = true;
    void callDaemonRpc<ReadonlyArray<string>>("chat.listUsedEmoji", { accountId })
      .catch(() => NONE)
      .then((emoji) => {
        if (isCurrent) setUsed(emoji);
      });
    return () => {
      isCurrent = false;
    };
  }, [accountId]);
  return used;
}
