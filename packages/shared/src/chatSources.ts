import { ChatSourceId } from "@airdust/contracts";

/** The apps whose conversations are shown as chats. */
export const CHAT_SOURCES: ReadonlyArray<ChatSourceId> = ChatSourceId.literals;

/** What people call each of them. */
export const CHAT_SOURCE_NAMES: Readonly<Record<ChatSourceId, string>> = {
  teams: "Teams",
  slack: "Slack",
  whatsapp: "WhatsApp",
};

/** Whether something came from a chat app rather than from mail, a calendar or notes. */
export function isChatSource(source: string | undefined): source is ChatSourceId {
  return CHAT_SOURCES.some((chat) => chat === source);
}
