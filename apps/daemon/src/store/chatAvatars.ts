import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChatMessageView } from "@airdust/contracts";

import { readPersonPictureUrl, SELF_PERSON, toPersonKey } from "./personPictures.ts";
import { sqlAll } from "./queryRows.ts";

type ChatAvatar = ChatMessageView["replierAvatars"][number];

/** The parts of a stored message that say who wrote it. */
export interface ChatSenderRow {
  readonly account_id: string;
  readonly sender_subject_id: string;
  readonly sender_avatar_url: string | null;
  readonly is_self: number;
}

interface ChatSenderLookRow extends ChatSenderRow {
  readonly sender_initials: string;
  readonly sender_tint: string;
}

const SENDER_LOOK_COLUMNS = `account_id, sender_subject_id, sender_initials, sender_tint,
  sender_avatar_url, (flags_mask & 8) != 0 AS is_self`;

/** Reads the picture of whoever wrote a message, if there is one. */
export function readSenderAvatarUrl(db: DatabaseSync, row: ChatSenderRow): string | undefined {
  const person = row.is_self === 1 ? SELF_PERSON : row.sender_subject_id;
  return row.sender_avatar_url ?? readPersonPictureUrl(db, row.account_id, person);
}

function toChatAvatar(db: DatabaseSync, row: ChatSenderLookRow): ChatAvatar {
  return {
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: readSenderAvatarUrl(db, row),
  };
}

function toChatAvatars(
  db: DatabaseSync,
  rows: ReadonlyArray<ChatSenderLookRow>,
  maxPeople: number,
): ReadonlyArray<ChatAvatar> {
  const people = new Map<string, ChatSenderLookRow>();
  for (const row of rows) {
    const person = row.is_self === 1 ? SELF_PERSON : toPersonKey(row.sender_subject_id);
    if (!people.has(person)) people.set(person, row);
  }
  return [...people.values()].slice(0, maxPeople).map((row) => toChatAvatar(db, row));
}

/** Lists up to three people who replied under a message. */
export function queryReplierAvatars(db: DatabaseSync, itemId: string): ReadonlyArray<ChatAvatar> {
  const rows = sqlAll<ChatSenderLookRow>(
    db,
    `SELECT DISTINCT ${SENDER_LOOK_COLUMNS} FROM items
     WHERE parent_item_id = ? AND id NOT LIKE 'msg-local-%'`,
    itemId,
  );
  return toChatAvatars(db, rows, 3);
}

/** Lists the two others who last wrote in a group. */
export function queryGroupAvatars(
  db: DatabaseSync,
  containerId: string,
): ReadonlyArray<ChatAvatar> {
  const rows = sqlAll<ChatSenderLookRow>(
    db,
    `SELECT ${SENDER_LOOK_COLUMNS}, MAX(created_at) AS last_written_ms
     FROM (SELECT * FROM items WHERE container_id = ? AND (flags_mask & 8) = 0
           ORDER BY created_at DESC LIMIT 200)
     GROUP BY sender_subject_id ORDER BY last_written_ms DESC`,
    containerId,
  );
  return toChatAvatars(db, rows, 2);
}
