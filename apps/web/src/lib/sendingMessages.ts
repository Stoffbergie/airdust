// @effect-diagnostics globalDate:off
import type { AnsweredMessage, ChatBodyBlock } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";
import { buildSenderVisual } from "@airdust/shared/senderVisual";
import { toChatBlocks } from "@airdust/shared/writtenText";

import type { OwnLook } from "./chatPersonContext.ts";
import { toSentText } from "./draftText.ts";
import { formatFileSize } from "./fileSize.ts";
import { isPicture } from "./outgoingFiles.ts";
import type { AcceptedText, WaitingText } from "./sendReply.ts";
import type { ChatEntry } from "./workspaceTypes.ts";

const SAME_GROUP_MS = 5 * 60_000;

/** The name each message was first shown under, by the id it has in the store. */
const firstKeys = new Map<string, string>();

const SENDING = "sending-";
const UNSENT = "unsent-";

function toSendingId(sendId: string): string {
  return `${SENDING}${sendId}`;
}

/** Whether a message came with the conversation, and is not one that was only written here. */
export function isLoadedMessage({ id }: Pick<ChatEntry, "id">): boolean {
  return !id.startsWith(SENDING) && !id.startsWith(UNSENT);
}

/** Names a message the same from the moment it was written until long after it was sent. */
export function toMessageKey({ id, delivery }: ChatEntry): string {
  if (delivery !== undefined && delivery.outboxId !== "") {
    if (delivery.sendId === undefined) firstKeys.delete(id);
    else firstKeys.set(id, toSendingId(delivery.sendId));
  }
  return firstKeys.get(id) ?? id;
}

function isSameGroup(previous: ChatEntry | undefined, sentAtMs: number, dayLabel: string): boolean {
  if (previous?.isSelf !== true || previous.dayLabel !== dayLabel) return false;
  return sentAtMs - previous.createdAt <= SAME_GROUP_MS;
}

function toQuote({ messageId, author, text }: AnsweredMessage): ChatBodyBlock {
  const quoted = { messageId, author, isSelf: author === "You", ...buildSenderVisual(author) };
  return { kind: "quote", spans: [{ text }], quoted: { ...quoted, time: "" } };
}

/** Shows a text the way its message will look, before the daemon has stored it. */
export function toSendingEntry(
  sending: (WaitingText | AcceptedText) & { readonly id: string },
  place: {
    readonly channelId: string;
    readonly parentId: string | undefined;
    readonly previous: ChatEntry | undefined;
    readonly self: OwnLook;
  },
): ChatEntry {
  const { id: sendId, sentAtMs = 0, attachments = [], answered } = sending;
  const { self } = place;
  const { body, written } = toSentText(sending, "plain");
  const blocks: ReadonlyArray<ChatBodyBlock> =
    written === undefined ? [{ kind: "text", spans: [{ text: body }] }] : toChatBlocks(written);
  const outboxId = "outboxId" in sending ? sending.outboxId : undefined;
  const dayLabel = formatDayLabel(sentAtMs, Date.now());
  return {
    id: toSendingId(sendId),
    channelId: place.channelId,
    parentId: place.parentId,
    author: self.name,
    authorId: self.id || undefined,
    isSelf: true,
    initials: self.initials,
    tint: self.tint,
    avatarUrl: self.avatarUrl,
    time: formatClock(sentAtMs),
    createdAt: sentAtMs,
    dayLabel,
    compact: isSameGroup(place.previous, sentAtMs, dayLabel),
    body,
    blocks: answered === undefined ? blocks : [toQuote(answered), ...blocks],
    highlighted: false,
    replyCount: 0,
    replierAvatars: [],
    reactions: [],
    attachments: attachments.map((file) => ({
      ...file,
      id: `${toSendingId(sendId)}:${file.id}`,
      sizeLabel: formatFileSize(file.sizeBytes),
      isInline: false,
      isDownloaded: isPicture(file) || file.mimeType.startsWith("video/"),
    })),
    links: [],
    delivery: {
      outboxId: outboxId ?? "",
      sendId,
      state: "sending",
      ...(outboxId !== undefined && { canTakeBack: true }),
    },
  };
}

/** Shows that a text was not sent. It has no outbox entry, as the daemon never took it. */
export function toFailedEntry(
  entry: ChatEntry,
  failure: { readonly sendId: string; readonly reason: string | undefined },
): ChatEntry {
  const id = `${UNSENT}${failure.sendId}`;
  return { ...entry, id, delivery: { outboxId: "", state: "failed", ...failure } };
}

/** Finds where a message that was not sent stands: where it was written, above what came since. */
export function findWrittenPlace(
  shown: ReadonlyArray<ChatEntry>,
  { sentAtMs = Infinity }: WaitingText,
): number {
  return shown.findLastIndex(({ createdAt }) => createdAt <= sentAtMs) + 1;
}

/** Puts in a message. One from somebody else below it names its author again. */
export function insertMessage(
  shown: ReadonlyArray<ChatEntry>,
  entry: ChatEntry,
  place: number,
): ReadonlyArray<ChatEntry> {
  const [next, ...rest] = shown.slice(place);
  const above = [...shown.slice(0, place), entry];
  if (next === undefined) return above;
  return [...above, next.isSelf ? next : { ...next, compact: false }, ...rest];
}
