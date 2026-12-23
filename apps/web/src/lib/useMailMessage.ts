import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MailThreadMessage } from "@airdust/contracts";

interface LoadResult {
  readonly requested: MailThreadMessage;
  readonly loaded: MailThreadMessage | null;
}

/**
 * Loads a thread message whose body was left out, once it is opened. It is loaded again whenever
 * the conversation is, and stays readable meanwhile.
 */
export function useMailMessage(
  inboxId: string,
  message: MailThreadMessage | undefined,
  isOpen: boolean,
) {
  const [latest, setLatest] = useState<LoadResult>();
  const result = latest?.requested.id === message?.id ? latest : undefined;
  const isDeferred = message?.isDeferred === true;
  const isWanted = isOpen && isDeferred && result?.requested !== message;

  useEffect(() => {
    if (!isWanted || message === undefined) return;
    let active = true;
    const finish = (loaded: MailThreadMessage | null) => {
      if (active) setLatest({ requested: message, loaded });
    };
    const keepLoaded = () => {
      if (!active) return;
      setLatest((previous) => {
        const isKept = previous?.requested.id === message.id && previous.loaded;
        return isKept ? previous : { requested: message, loaded: null };
      });
    };
    void callDaemonRpc<MailThreadMessage | null>("mail.getMessage", {
      inboxId,
      messageId: message.id,
    })
      .then(finish)
      .catch(keepLoaded);
    return () => {
      active = false;
    };
  }, [isWanted, inboxId, message]);

  return {
    message: isDeferred ? (result?.loaded ?? undefined) : message,
    hasFailed: isDeferred && result?.loaded === null,
    retry: () => setLatest(undefined),
  };
}
