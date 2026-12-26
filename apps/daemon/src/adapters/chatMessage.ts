import type { AvatarTint, ChatBodyBlock, ChatReactionView } from "@airdust/contracts";

/** Shown for someone whose name the provider does not say, or not yet. */
export const UNNAMED_PERSON = "Unknown person";

/** A file shared in a Teams or Slack message. */
export interface ParsedChatFile {
  readonly externalId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

/** One Teams or Slack message in the shape both providers store. */
export interface ParsedChatMessage {
  readonly externalId: string;
  /** Id the sending app gave the message. */
  readonly clientMessageId?: string | undefined;
  readonly parentExternalId?: string | undefined;
  /** True for a thread reply its author also sent to the channel. */
  readonly isAlsoInChannel?: boolean | undefined;
  /** True for a thread reply that was downloaded with the channel instead of with its thread. */
  readonly cameWithChannel?: boolean | undefined;
  readonly senderSubjectId: string;
  /** True when an app wrote it, which can carry the id of a person. */
  readonly isFromApp?: boolean | undefined;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly editedAtMs?: number | undefined;
  readonly bodyText: string;
  readonly blocks: ReadonlyArray<ChatBodyBlock>;
  readonly isMention: boolean;
  readonly replyCount: number;
  readonly latestReplyMs?: number | undefined;
  readonly reactions: ReadonlyArray<ChatReactionView>;
  readonly files: ReadonlyArray<ParsedChatFile>;
  /** What the provider sent, kept while someone in the message still has to be named. */
  readonly unnamedSource?: unknown;
}

/** Text shown where only one line fits, naming the files when a message has no words. */
export function chatMessagePreview(message: ParsedChatMessage): string {
  if (message.bodyText.length > 0) return message.bodyText;
  return message.files.map((file) => file.name).join(", ");
}
