import { useCallback, useEffect, useRef, useState } from "react";

import type { MailThreadMessage } from "@airdust/contracts";
import { rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

function findOpenedMessage(
  messages: ReadonlyArray<MailThreadMessage>,
  openedMessageId: string | null,
): MailThreadMessage | undefined {
  return messages.find((message) => rowIdOfShownMessage(message.id) === openedMessageId);
}

/**
 * Returns a function that brings the message opened from a search result into view. It works once
 * per pick, so new mail never moves what is being read or answered.
 */
function useScrollToOpened(
  openedMessageId: string | null,
  pickCount: number,
): (row: HTMLElement | null) => void {
  const scrolledFor = useRef<string>(null);
  const pick = `${String(pickCount)}:${openedMessageId ?? ""}`;
  useEffect(() => {
    if (openedMessageId === null) scrolledFor.current = null;
  }, [openedMessageId]);
  return useCallback(
    (row) => {
      if (scrolledFor.current === pick) return;
      scrolledFor.current = pick;
      row?.scrollIntoView({ block: "start" });
    },
    [pick],
  );
}

/**
 * Finds the message a search result meant, and splits the conversation into the folded messages and
 * those shown in full below them. That is only the newest, unless the opened message was the newest
 * when it was picked: then newer mail goes below it instead of taking its place.
 */
export function useOpenedMessage(
  messages: ReadonlyArray<MailThreadMessage>,
  openedMessageId: string | null,
  pickCount: number,
) {
  const [keptInFullId, setKeptInFullId] = useState<string | null>(null);
  const opened = findOpenedMessage(messages, openedMessageId);
  const isNewest = opened !== undefined && opened === messages.at(-1);
  if (isNewest && openedMessageId !== keptInFullId) setKeptInFullId(openedMessageId);
  const isFirstInFull = opened !== undefined && openedMessageId === keptInFullId;
  const start = isFirstInFull ? messages.indexOf(opened) : -1;
  return {
    opened,
    folded: messages.slice(0, start),
    firstInFull: messages.at(start),
    newerInFull: isFirstInFull ? messages.slice(start + 1) : [],
    scrollToOpened: useScrollToOpened(openedMessageId, pickCount),
  };
}
