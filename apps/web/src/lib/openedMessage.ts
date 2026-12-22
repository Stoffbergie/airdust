import { useCallback, useEffect, useRef, useState } from "react";

import type { MailThreadMessage } from "@airdust/contracts";
import { findShownMessage, rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

/**
 * Finds the message that was opened or that a reply was started on by the id it had then, a link's
 * without the ending. It is followed from there, also when it moves or when Mail fills in its
 * sender or Message-ID, which changes its id.
 */
export function useFollowedMessage(
  messages: ReadonlyArray<MailThreadMessage>,
  id: string | null | undefined,
): MailThreadMessage | undefined {
  const [followed, setFollowed] = useState<{
    readonly id: typeof id;
    readonly message: MailThreadMessage;
  }>();
  const last = followed?.id === id ? followed?.message : undefined;
  const found =
    findShownMessage(messages, last?.id ?? id ?? "") ??
    messages.find((message) =>
      last === undefined
        ? rowIdOfShownMessage(message.id) === id
        : rowIdOfShownMessage(message.id) === rowIdOfShownMessage(last.id) &&
          message.createdAt === last.createdAt,
    );
  if (found !== undefined && found !== last) setFollowed({ id, message: found });
  return found;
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
  const opened = useFollowedMessage(messages, openedMessageId);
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
