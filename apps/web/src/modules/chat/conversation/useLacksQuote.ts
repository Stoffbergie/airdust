import { useEffect, useState } from "react";

import { callDaemonRpc, followDaemonRevisions } from "@airdust/client-runtime/daemonClient";

import { isWhatsApp } from "../../whatsapp/whatsappSending.ts";

/**
 * Whether what is written in a box goes out without a quote, because WhatsApp cannot quote the
 * message it answers. In a thread it answers one without any being picked. What can be quoted may
 * change with every message that comes in.
 */
export function useLacksQuote(box: {
  readonly accountId: string | undefined;
  readonly channelId: string;
  readonly parentId: string | undefined;
  readonly answersId: string | undefined;
}): boolean {
  const { accountId, channelId, parentId, answersId } = box;
  const isAnswer = isWhatsApp(accountId) && (answersId ?? parentId) !== undefined;
  const asked = JSON.stringify({ channelId, parentId, answersId });
  const [refused, setRefused] = useState<string>();
  useEffect(() => {
    if (!isAnswer) return undefined;
    let isCurrent = true;
    let seenRevision: number | undefined;
    const ask = async () => {
      const answer = await callDaemonRpc<{ readonly canQuote: boolean }>(
        "chat.canQuote",
        JSON.parse(asked) as Record<string, unknown>,
      ).catch(() => undefined);
      if (isCurrent && answer !== undefined) setRefused(answer.canQuote ? undefined : asked);
    };
    const stop = followDaemonRevisions((revision) => {
      if (revision === seenRevision) return;
      seenRevision = revision;
      void ask();
    });
    void ask();
    return () => {
      isCurrent = false;
      stop();
    };
  }, [isAnswer, asked]);
  return isAnswer && refused === asked;
}
