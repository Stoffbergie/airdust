import type {
  AvatarTint,
  ChatBodyBlock,
  ChatButtonView,
  ChatReactionView,
} from "@airdust/contracts";

import type { OwnEmoji } from "../../emoji/store/storedOwnEmoji.ts";
import { toPersonKey } from "../../people/store/personPictures.ts";
import { listChatFileNames } from "./chatFileNames.ts";

/** Shown for someone whose name the provider does not say, or not yet. */
export const UNNAMED_PERSON = "Unknown person";

/** Where a file is and how it looks. Kept with the file, so only addresses its provider gave. */
export interface ChatFilePlace {
  readonly url?: string | undefined;
  /** A small picture of it. */
  readonly previewUrl?: string | undefined;
  /** Where it opens in the browser, for a file that needs a sign-in Airdust does not have. */
  readonly webUrl?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly durationMs?: number | undefined;
  readonly waveform?: ReadonlyArray<number> | undefined;
}

/** What a link leads to, as its provider describes it. */
export interface ParsedChatLink {
  readonly url: string;
  readonly title: string;
  readonly pictureUrl?: string | undefined;
}

/** A file shared in a Teams or Slack message. */
export interface ParsedChatFile {
  readonly externalId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly place: ChatFilePlace;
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
  /** Where the picture is that an app gave this message alone. */
  readonly senderPictureUrl?: string | undefined;
  /** Set when an app wrote it, which can carry the id of a person. */
  readonly app?: "app" | "workflow" | undefined;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly editedAtMs?: number | undefined;
  readonly bodyText: string;
  readonly blocks: ReadonlyArray<ChatBodyBlock>;
  readonly isMention: boolean;
  /** True for a reply of somebody else in a thread the person started or had written in by then. */
  readonly isInOwnThread?: boolean | undefined;
  /** True when it names everyone in the conversation, as `@channel` does. */
  readonly isForEveryone?: boolean | undefined;
  readonly replyCount: number;
  readonly latestReplyMs?: number | undefined;
  readonly reactions: ReadonlyArray<ChatReactionView>;
  readonly files: ReadonlyArray<ParsedChatFile>;
  readonly links: ReadonlyArray<ParsedChatLink>;
  readonly buttons?: ReadonlyArray<ChatButtonView> | undefined;
  /** Emoji people made themselves that it uses, where the provider only tells of them there. */
  readonly ownEmoji?: ReadonlyArray<OwnEmoji> | undefined;
  /** True for what stays in the place of a deleted message. */
  readonly isDeleted?: boolean | undefined;
  /** What the provider sent, kept while someone in the message still has to be named. */
  readonly unnamedSource?: unknown;
}

/** Text shown where only one line fits, naming the files when a message has no words. */
export function chatMessagePreview(message: ParsedChatMessage): string {
  if (message.bodyText.length > 0) return message.bodyText;
  return listChatFileNames(message.files);
}

/** Whether a message is a reply that was not also sent to its channel. */
export function isOnlyInThread(message: ParsedChatMessage): boolean {
  return message.parentExternalId !== undefined && message.isAlsoInChannel !== true;
}

/**
 * Whether a message comes in with the posts of a channel: what a person wrote there and not only in
 * a thread, and any reply in a thread of the person.
 */
export function comesWithPosts(message: ParsedChatMessage): boolean {
  if (message.isInOwnThread === true) return true;
  return message.app === undefined && !isOnlyInThread(message);
}

const MAX_REACTORS = 30;

/** Lists who else reacted with one emoji, in the form people are stored in. */
export function listReactors(
  personIds: ReadonlyArray<string>,
  selfId: string,
): ReadonlyArray<string> {
  return personIds
    .filter((id) => id !== "" && id !== selfId)
    .slice(0, MAX_REACTORS)
    .map(toPersonKey);
}
