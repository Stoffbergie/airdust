import { createContext, type RefObject, useEffect } from "react";

import type { ChannelDetailsView, ChannelMemberView } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import type { ChatEntry, NewChatPersonRef } from "../../../workspace/workspaceTypes.ts";
import type { ChatPersonFallback } from "./chatPersonIdentity.ts";
import type { MentionedGroup } from "./useChatGroup.ts";

/** Someone in a conversation, with what the message they were picked at says about them. */
export interface PickedPerson {
  readonly personId: string;
  readonly fallback: ChatPersonFallback;
}

export interface ChatPersonContextValue {
  readonly channelId: string;
  readonly accountId?: string | undefined;
  readonly selfPersonId?: string | undefined;
  readonly revision: number;
  readonly onOpenChat: (chatId: string) => void;
  /** Absent where no chat can be started. */
  readonly onStartChat?: ((person: NewChatPersonRef) => void) | undefined;
  /** What a mention of everyone here says, such as the name of the channel or its team. */
  readonly ownNames?: ReadonlyArray<string> | undefined;
  /** Shows who is in a group beside the conversation, or in the conversation itself. */
  readonly onShowPeople?: ((group: MentionedGroup | "everyone here") => void) | undefined;
  /** Shows who someone is beside the conversation. */
  readonly onShowPerson?: ((person: PickedPerson) => void) | undefined;
  readonly onOpenCalendarEvent?: ((eventId: string) => void) | undefined;
}

/** Resolves the signed-in user's normalized person key for the account id of a chat app. */
export function resolveSelfPersonId(accountId: string | undefined): string | undefined {
  if (accountId === undefined) return undefined;
  const parts = accountId.toLowerCase().split(":");
  const ownId = parts.at(-1) ?? "";
  if (ownId.length === 0) return undefined;
  if (parts[0] === "teams") return `8:orgid:${ownId}`;
  return isChatSource(parts[0]) ? ownId : undefined;
}

/** The message whose text is shown, for what is asked about it or made from its words. */
export const ChatMessageContext = createContext<ChatEntry | undefined>(undefined);

/** Where a message says what went wrong with something in its text, below all of that text. */
export const ChatMessageNotesContext = createContext<RefObject<HTMLElement | null> | undefined>(
  undefined,
);

/** Shared callbacks and revision for person cards opened from messages in a conversation. */
export const ChatPersonContext = createContext<ChatPersonContextValue>({
  channelId: "",
  revision: 0,
  onOpenChat: () => undefined,
});

/** How a person looks on their messages. */
export type OwnLook = Omit<ChannelMemberView, "isSelf" | "presence" | "dmId">;

/** How the person last looked in each account, for chats they have not written in yet. */
const knownLooks = new Map<string, OwnLook>();

const NOT_KNOWN: OwnLook = { id: "", name: "You", initials: "YO", tint: "e" };

/** How the person looks on a message they write in a chat of this account. */
export function useOwnLook(accountId: string, details: ChannelDetailsView | null): OwnLook {
  const own = details?.recentWriters.find((writer) => writer.isSelf);
  useEffect(() => {
    if (own !== undefined) knownLooks.set(accountId, own);
  }, [accountId, own]);
  return own ?? knownLooks.get(accountId) ?? NOT_KNOWN;
}
