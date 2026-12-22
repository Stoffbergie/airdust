import type { AvatarTint, ChatBodyBlock, ChatReactionView } from "@airdust/contracts";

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
  readonly parentExternalId?: string | undefined;
  readonly senderSubjectId: string;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly editedAtMs?: number | undefined;
  readonly bodyText: string;
  readonly blocks: ReadonlyArray<ChatBodyBlock>;
  readonly isMention: boolean;
  readonly replyCount: number;
  readonly reactions: ReadonlyArray<ChatReactionView>;
  readonly files: ReadonlyArray<ParsedChatFile>;
}

/** Text shown where only one line fits, naming the files when a message has no words. */
export function chatMessagePreview(message: ParsedChatMessage): string {
  if (message.bodyText.length > 0) return message.bodyText;
  return message.files.map((file) => file.name).join(", ");
}
