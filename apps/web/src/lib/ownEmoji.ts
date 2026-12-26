import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { OwnEmojiList } from "@airdust/contracts";

/** Where the picture of an emoji is that a Slack workspace made itself. */
export function ownEmojiUrl(accountId: string | undefined, name: string): string {
  return `/api/own-emoji?${new URLSearchParams({ accountId: accountId ?? "", name }).toString()}`;
}

/** The emoji of one Slack workspace: those known here at once, then what Slack has now. */
export function useOwnEmoji(accountId: string | undefined): OwnEmojiList | undefined {
  const [found, setFound] = useState<OwnEmojiList & { readonly accountId: string }>();
  useEffect(() => {
    if (accountId?.startsWith("slack:") !== true) return undefined;
    let isCurrent = true;
    const load = async (refresh: boolean) => {
      const params = { accountId, refresh };
      const list = await callDaemonRpc<OwnEmojiList>("chat.listOwnEmoji", params);
      if (isCurrent) setFound({ ...list, accountId });
    };
    void load(false)
      .then(() => load(true))
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [accountId]);
  return found?.accountId === accountId ? found : undefined;
}
