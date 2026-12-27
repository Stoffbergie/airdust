import { createContext } from "react";

export interface ChatPersonContextValue {
  readonly channelId: string;
  readonly accountId?: string | undefined;
  readonly revision: number;
  readonly onOpenChat: (chatId: string) => void;
  readonly onOpenCalendarEvent?: ((eventId: string) => void) | undefined;
}

/** Shared callbacks and revision for person cards opened from messages in a conversation. */
export const ChatPersonContext = createContext<ChatPersonContextValue>({
  channelId: "",
  revision: 0,
  onOpenChat: () => undefined,
});
