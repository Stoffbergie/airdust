import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChatMessageView } from "@airdust/contracts";

import { sqlAll } from "../../../../store/queryRows.ts";
import {
  type FindPictureUrl,
  readPersonPictureUrl,
  SELF_PERSON,
  toPersonKey,
} from "../../../people/store/personPictures.ts";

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

/** Finds the picture of whoever wrote a message, if there is one. */
export function findSenderAvatarUrl(
  findPicture: FindPictureUrl,
  row: ChatSenderRow,
): string | undefined {
  const person = row.is_self === 1 ? SELF_PERSON : row.sender_subject_id;
  return row.sender_avatar_url ?? findPicture(row.account_id, person);
}

/** Reads the picture of whoever wrote one message, if there is one. */
export function readSenderAvatarUrl(db: DatabaseSync, row: ChatSenderRow): string | undefined {
  return findSenderAvatarUrl((...person) => readPersonPictureUrl(db, ...person), row);
}

/** Takes no more rows than it needs to find this many people. */
function pickFirstPeople(
  rows: Iterable<ChatSenderLookRow>,
  maxPeople: number,
): ReadonlyArray<ChatSenderLookRow> {
  const people = new Map<string, ChatSenderLookRow>();
  for (const row of rows) {
    const person = row.is_self === 1 ? SELF_PERSON : toPersonKey(row.sender_subject_id);
    if (!people.has(person)) people.set(person, row);
    if (people.size === maxPeople) break;
  }
  return [...people.values()];
}

function toChatAvatar(row: ChatSenderLookRow, avatarUrl: string | undefined): ChatAvatar {
  return { initials: row.sender_initials, tint: row.sender_tint as AvatarTint, avatarUrl };
}

/** Lists up to three people who replied under a message. */
export function queryReplierAvatars(db: DatabaseSync, itemId: string): ReadonlyArray<ChatAvatar> {
  const rows = sqlAll<ChatSenderLookRow>(
    db,
    `SELECT DISTINCT ${SENDER_LOOK_COLUMNS} FROM items
     WHERE parent_item_id = ? AND id NOT LIKE 'msg-local-%'`,
    itemId,
  );
  return pickFirstPeople(rows, 3).map((row) => toChatAvatar(row, readSenderAvatarUrl(db, row)));
}

/** Lists the two others who last wrote in a group. */
export function queryGroupAvatars(
  db: DatabaseSync,
  containerId: string,
  findPicture: FindPictureUrl,
): ReadonlyArray<ChatAvatar> {
  const newest: Iterable<unknown> = db
    .prepare(
      `SELECT ${SENDER_LOOK_COLUMNS} FROM items WHERE container_id = ? AND (flags_mask & 8) = 0
       ORDER BY created_at DESC LIMIT 200`,
    )
    .iterate(containerId);
  return pickFirstPeople(newest as Iterable<ChatSenderLookRow>, 2).map((row) =>
    toChatAvatar(row, findSenderAvatarUrl(findPicture, row)),
  );
}
