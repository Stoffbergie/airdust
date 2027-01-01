// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { ChatReactionView } from "@airdust/contracts";

import { DAY_MS, parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import { FROM_APP_FLAG } from "../../chat/store/messages/chatAuthorId.ts";
import { toPersonKey } from "../../people/store/personPictures.ts";

/** Edits and reactions have no index by person, so only those to recent messages are looked up. */
const LOOKS_BACK_MS = 3 * DAY_MS;

/** What people did in chats: what they wrote, when they changed that, and how they reacted. */
interface ChatActivity {
  readonly senderSubjectId: string;
  readonly createdAtMs: number;
  readonly editedAtMs?: number | null | undefined;
  /** Set when an app wrote it, maybe in the name of a person. */
  readonly app?: unknown;
  readonly reactions: ReadonlyArray<ChatReactionView>;
}

/** When each person of an account last did something, by account and person. */
type ActivityByAccount = Map<string, Map<string, number>>;

const activityByStore = new WeakMap<DatabaseSync, ActivityByAccount>();

/**
 * Finds the newest message of everyone in an account. Goes from one sender of a chat to the next in
 * the index of senders, so it reads few rows however much they wrote.
 */
const NEWEST_BY_SENDER_SQL = `
  WITH RECURSIVE senders(chat, sender) AS (
    SELECT c.id, (SELECT MIN(i.sender_subject_id) FROM items i WHERE i.container_id = c.id)
    FROM containers c WHERE c.account_id = ?
    UNION ALL
    SELECT chat, (SELECT MIN(i.sender_subject_id) FROM items i
                  WHERE i.container_id = chat AND i.sender_subject_id > sender)
    FROM senders WHERE sender IS NOT NULL
  )
  SELECT sender, MAX((SELECT i.created_at FROM items i
    WHERE i.container_id = chat AND i.sender_subject_id = sender
      AND (i.flags_mask & ${String(FROM_APP_FLAG)}) = 0
    ORDER BY i.created_at DESC LIMIT 1)) AS atMs
  FROM senders WHERE sender IS NOT NULL GROUP BY sender`;

const RECENT_CHANGES_SQL = `
  SELECT sender_subject_id AS senderSubjectId, created_at AS createdAtMs, edited_at AS editedAtMs,
         reactions_json AS reactionsJson, NULLIF(flags_mask & ${String(FROM_APP_FLAG)}, 0) AS app
  FROM items WHERE account_id = ? AND created_at > ?
    AND (edited_at IS NOT NULL OR instr(reactions_json, '"times"') > 0)`;

function addActivity(activity: Map<string, number>, personId: string, atMs: number): void {
  const key = toPersonKey(personId);
  if (atMs > (activity.get(key) ?? 0)) activity.set(key, atMs);
}

function addMessage(activity: Map<string, number>, message: ChatActivity): void {
  if (message.app === undefined || message.app === null) {
    const atMs = Math.max(message.createdAtMs, message.editedAtMs ?? 0);
    addActivity(activity, message.senderSubjectId, atMs);
  }
  for (const { times = {} } of message.reactions) {
    for (const [personId, atMs] of Object.entries(times)) addActivity(activity, personId, atMs);
  }
}

function readActivity(db: DatabaseSync, accountId: string): Map<string, number> {
  const activity = new Map<string, number>();
  const newest = sqlAll<{ readonly sender: string; readonly atMs: number | null }>(
    db,
    NEWEST_BY_SENDER_SQL,
    accountId,
  );
  for (const { sender, atMs } of newest) addActivity(activity, sender, atMs ?? 0);
  const changed = sqlAll<Omit<ChatActivity, "reactions"> & { readonly reactionsJson: string }>(
    db,
    RECENT_CHANGES_SQL,
    accountId,
    Date.now() - LOOKS_BACK_MS,
  );
  for (const message of changed) {
    addMessage(activity, { ...message, reactions: parseJsonSafe(message.reactionsJson, []) });
  }
  return activity;
}

/** Keeps up with a message that was just stored, once the account was looked through. */
export function noteActivity(db: DatabaseSync, accountId: string, message: ChatActivity): void {
  const activity = activityByStore.get(db)?.get(accountId);
  if (activity !== undefined) addMessage(activity, message);
}

/** Looks through what is stored of an account, unless that was done before. */
export function learnActivity(db: DatabaseSync, accountId: string): ReadonlyMap<string, number> {
  const byAccount: ActivityByAccount = activityByStore.get(db) ?? new Map();
  activityByStore.set(db, byAccount);
  const activity = byAccount.get(accountId) ?? readActivity(db, accountId);
  byAccount.set(accountId, activity);
  return activity;
}

/** Reads when someone last wrote, edited or reacted in any chat of an account. */
export function readLastActivityMs(
  db: DatabaseSync,
  accountId: string,
  personId: string,
): number | undefined {
  const atMs = learnActivity(db, accountId).get(toPersonKey(personId));
  return atMs === undefined ? undefined : Math.min(atMs, Date.now());
}
