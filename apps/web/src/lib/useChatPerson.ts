import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatPersonView } from "@airdust/contracts";

interface OpenPersonReply {
  readonly person: ChatPersonView | null;
  readonly isReached: boolean;
}

interface PersonRead {
  readonly key: string;
  readonly person: ChatPersonView | null;
}

/**
 * Reads what is stored about someone in a conversation, and asks Teams or Slack to refresh their
 * profile and presence once the card opens.
 */
export function useChatPerson(options: {
  readonly channelId: string;
  readonly personId: string;
  readonly isOpen: boolean;
  readonly revision: number;
}): ChatPersonView | null {
  const { channelId, personId, isOpen, revision } = options;
  const key = `${channelId} ${personId}`;
  const [read, setRead] = useState<PersonRead | null>(null);
  const [refreshedKey, setRefreshedKey] = useState("");
  if (!isOpen && refreshedKey.length > 0) setRefreshedKey("");

  useEffect(() => {
    if (revision < 0 || !isOpen || channelId.length === 0 || personId.length === 0) return;
    let active = true;
    void callDaemonRpc<ChatPersonView | null>("chat.getPerson", { channelId, personId })
      .then((person) => {
        if (active) setRead({ key, person });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isOpen, channelId, personId, revision, key]);

  const needsRefresh = refreshedKey !== key;
  useEffect(() => {
    if (
      revision < 0 ||
      !isOpen ||
      !needsRefresh ||
      channelId.length === 0 ||
      personId.length === 0
    ) {
      return;
    }
    let active = true;
    void callDaemonRpc<OpenPersonReply>("chat.openPerson", { channelId, personId })
      .then((reply) => {
        if (!active) return;
        if (reply.person !== null) setRead({ key, person: reply.person });
        if (reply.isReached || reply.person?.name !== undefined) setRefreshedKey(key);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isOpen, needsRefresh, channelId, personId, revision, key]);

  return read?.key === key ? read.person : null;
}
