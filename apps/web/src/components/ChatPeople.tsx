import { type ReactNode, useMemo } from "react";

import {
  ChatPersonContext,
  ChatRevisionContext,
  resolveSelfPersonId,
} from "../lib/chatPersonContext.ts";
import { useOwnEmojiReading } from "../lib/ownEmoji.ts";
import { useSteadyCallback } from "../lib/useSteadyCallback.ts";

/**
 * What the messages of a conversation share: who is in it, and the emoji its workspace made. It
 * stays the same while the conversation does, so that a sync does not draw every message again.
 */
export function ChatPeople(props: {
  readonly channelId: string;
  readonly accountId: string | undefined;
  readonly revision: number;
  readonly onOpenChat: (chatId: string) => void;
  readonly onOpenCalendarEvent?: ((eventId: string) => void) | undefined;
  readonly children: ReactNode;
}) {
  const { channelId, accountId, revision } = props;
  useOwnEmojiReading(accountId, revision);
  const readRevision = useSteadyCallback(() => revision);
  const onOpenChat = useSteadyCallback(props.onOpenChat);
  const openEvent = useSteadyCallback((id: string) => props.onOpenCalendarEvent?.(id));
  const onOpenCalendarEvent = props.onOpenCalendarEvent === undefined ? undefined : openEvent;
  const people = useMemo(
    () => ({
      channelId,
      accountId,
      selfPersonId: resolveSelfPersonId(accountId),
      readRevision,
      onOpenChat,
      onOpenCalendarEvent,
    }),
    [channelId, accountId, readRevision, onOpenChat, onOpenCalendarEvent],
  );
  return (
    <ChatPersonContext value={people}>
      <ChatRevisionContext value={revision}>{props.children}</ChatRevisionContext>
    </ChatPersonContext>
  );
}
