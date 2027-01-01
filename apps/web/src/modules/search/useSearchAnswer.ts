import { useEffect, useEffectEvent, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SearchAnswerView } from "@airdust/contracts";

interface SearchReply {
  readonly text: string;
  /** The state of the store it was asked at. */
  readonly revision: number;
  /** Nothing when the search failed. */
  readonly answer: SearchAnswerView | undefined;
}

/**
 * Asks on every change of the text, without waiting for a pause: the daemon stops an older search
 * when a newer one comes in. The last reply stays until the next one is there. An empty text gets
 * the search ready.
 */
export function useSearchAnswer(options: {
  readonly text: string;
  readonly accountId: string | undefined;
  readonly revision: number;
  readonly onReply: (reply: SearchReply) => void;
}): SearchReply | undefined {
  const { text, accountId, revision } = options;
  const [reply, setReply] = useState<SearchReply>();
  const isBlank = text.trim() === "";
  if (isBlank && reply !== undefined) setReply(undefined);
  const receive = useEffectEvent((next: SearchReply) => {
    if (isBlank) return;
    setReply(next);
    options.onReply(next);
  });

  useEffect(() => {
    let isCurrent = true;
    const query = text.trim() === "" ? "" : text;
    void callDaemonRpc<SearchAnswerView>("search.answer", { query, accountId })
      .catch(() => undefined)
      .then((answer) => {
        if (isCurrent) receive({ text, revision, answer });
      });
    return () => {
      isCurrent = false;
    };
  }, [text, accountId, revision]);

  return reply;
}
