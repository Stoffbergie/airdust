import { createContext } from "react";

export interface ChatPersonContextValue {
  readonly channelId: string;
  readonly accountId?: string | undefined;
  readonly selfPersonId?: string | undefined;
  readonly revision: number;
  readonly onOpenChat: (chatId: string) => void;
  readonly onOpenCalendarEvent?: ((eventId: string) => void) | undefined;
}

/** Resolves the signed-in user's normalized person key for a Teams or Slack account id. */
export function resolveSelfPersonId(accountId: string | undefined): string | undefined {
  if (accountId === undefined) return undefined;
  const parts = accountId.toLowerCase().split(":");
  const ownId = parts.at(-1) ?? "";
  if (ownId.length === 0) return undefined;
  if (parts[0] === "teams") return `8:orgid:${ownId}`;
  if (parts[0] === "slack") return ownId;
  return undefined;
}

/** The message whose text is shown, for what only its source knows about it. */
export const ChatMessageIdContext = createContext("");

/** Shared callbacks and revision for person cards opened from messages in a conversation. */
export const ChatPersonContext = createContext<ChatPersonContextValue>({
  channelId: "",
  revision: 0,
  onOpenChat: () => undefined,
});
