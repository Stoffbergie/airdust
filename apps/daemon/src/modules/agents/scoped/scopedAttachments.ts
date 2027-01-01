import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "../../../store/queryRows.ts";
import type { ScopedItem } from "./ScopedItem.ts";
import { readScopedItem } from "./ScopedReads.ts";

/** Which file to read: its name, and the message it is in or the conversation of that. */
export interface AttachmentRequest {
  readonly id: string;
  readonly name: string;
}

/** A file of a message that the connection may read. */
export interface AttachmentPlace {
  readonly kind: "mail" | "chat";
  readonly messageId: string;
  readonly name: string;
}

/** Why the text of a file cannot be given. */
export interface FileProblem {
  readonly problem:
    | "notHere"
    | "notConnected"
    | "refused"
    | "sameName"
    | "noText"
    | "tooLarge"
    | "hasPassword"
    | "onlyPictures"
    | "damaged";
}

export type FileText = { readonly text: string } | FileProblem;

export type ReadFile = (place: AttachmentPlace) => Promise<FileText>;

/** A file that was found, with what it says and the conversation it is in. */
export interface ScopedAttachment extends AttachmentPlace {
  readonly item: ScopedItem;
  readonly file: FileText;
}

interface MessageWithFiles {
  readonly id: string;
  readonly attachments?: ReadonlyArray<string> | undefined;
}

/** Finds the message an entry of the inbox in a chat is about, which can be further back by now. */
function findInboxMessageId(db: DatabaseSync, id: string): string | undefined {
  const sql = `SELECT target_id FROM inbox_items WHERE id = ? AND channel_id IS NOT NULL`;
  return sqlGet<{ readonly target_id: string }>(db, sql, id)?.target_id;
}

/** Finds the newest message with this file in what `read` gives for the id, so never in more. */
function findInConversation(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { id, name }: AttachmentRequest,
): Omit<ScopedAttachment, "file"> | undefined {
  const request = { id, offset: undefined, limit: undefined, isFull: true };
  const item = readScopedItem(db, accountIds, request);
  if (item?.kind !== "mail" && item?.kind !== "chat") return undefined;
  const messages = item["messages"] as ReadonlyArray<MessageWithFiles>;
  const named = messages.find((message) => message.id === id);
  const message = (named ? [named] : messages).findLast(({ attachments }) =>
    attachments?.includes(name),
  );
  return message && { kind: item.kind, messageId: message.id, name, item };
}

/** Finds a file in the message that is named, or else in the conversation around it. */
export function findScopedAttachment(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { id, name }: AttachmentRequest,
): Omit<ScopedAttachment, "file"> | undefined {
  const messageId = findInboxMessageId(db, id);
  const inMessage = messageId && findInConversation(db, accountIds, { id: messageId, name });
  return inMessage || findInConversation(db, accountIds, { id, name });
}
