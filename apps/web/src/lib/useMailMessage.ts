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
export function useMailMessage(inboxId: string, message: MailThreadMessage, isOpen: boolean) {
  const [result, setResult] = useState<LoadResult>();
  const isWanted = isOpen && message.isDeferred === true && result?.requested !== message;

  useEffect(() => {
    if (!isWanted) return;
    let active = true;
    const finish = (loaded: MailThreadMessage | null) => {
      if (active) setResult({ requested: message, loaded });
    };
    const keepLoaded = () => {
      if (active) setResult((prev) => (prev?.loaded ? prev : { requested: message, loaded: null }));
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
    message: message.isDeferred === true ? (result?.loaded ?? undefined) : message,
    hasFailed: message.isDeferred === true && result?.loaded === null,
    retry: () => setResult(undefined),
  };
}
