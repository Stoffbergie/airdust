// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { isUsedEmojiIndexMade, MAY_USE_EMOJI_SQL } from "../../../store/laterIndexes.ts";
import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { CHAT_SOURCES_SQL } from "../../chat/store/chatSourcesSql.ts";
import { type BodyRow, hasOwnWords } from "../../chat/store/messages/chatMessageBody.ts";
import { parseChatReactions } from "../../chat/store/messages/storedReactions.ts";
import { listOwnEmoji } from "./storedOwnEmoji.ts";

/** How far back in an account is counted, so that counting stays quick and habits stay current. */
const COUNTED_MESSAGES = 10_000;
const COUNT_AGAIN_AFTER_MS = 600_000;
/** Without its index a count reads every message, so it waits until that can have been made. */
const COUNT_WITHOUT_INDEX_AFTER_MS = 120_000;
const FAVOURITES = ["👍", "❤️", "😂"];
const SHOWN = 3;
const EMOJI = /\p{RGI_Emoji}/gv;
const OWN_EMOJI = /^:([^:\s]+):$/;
const WRITTEN_OWN_EMOJI = /:[^:\s]+:/g;

interface EmojiCount {
  readonly countedAtMs: number;
  readonly byEmoji: ReadonlyMap<string, number>;
}

const countByAccount = new Map<string, EmojiCount>();

/** Counts the emoji of the account a message is in again before they are next shown. */
export function forgetEmojiCount(db: DatabaseSync, itemId: string): void {
  const message = sqlGet<{ readonly account_id: string }>(
    db,
    `SELECT account_id FROM items WHERE id = ?`,
    itemId,
  );
  if (message !== undefined) countByAccount.delete(message.account_id);
}

function listWrittenEmoji(text: string): ReadonlyArray<string> {
  return [...(text.match(EMOJI) ?? []), ...(text.match(WRITTEN_OWN_EMOJI) ?? [])];
}

interface CountedMessage extends BodyRow {
  readonly isSelf: number;
  readonly reactions: string;
}

function listEmojiOfMessage(row: CountedMessage): ReadonlySet<string> {
  const given = parseChatReactions(row.reactions).filter(({ meReacted }) => meReacted);
  const written = row.isSelf === 1 ? listWrittenEmoji(row.snippet) : [];
  const own = written.length > 0 && hasOwnWords(row) ? written : [];
  return new Set([...given.map(({ emoji }) => emoji), ...own]);
}

/** Counts in how many of its latest messages the person of an account used each emoji. */
function countEmoji(db: DatabaseSync, accountId: string): ReadonlyMap<string, number> {
  const known = countByAccount.get(accountId);
  if (known !== undefined && Date.now() - known.countedAtMs < COUNT_AGAIN_AFTER_MS) {
    return known.byEmoji;
  }
  if (performance.now() < COUNT_WITHOUT_INDEX_AFTER_MS && !isUsedEmojiIndexMade(db)) {
    return known?.byEmoji ?? new Map();
  }
  const rows = sqlAll<CountedMessage>(
    db,
    `SELECT (flags_mask & 8) != 0 AS isSelf, snippet, reactions_json AS reactions,
       b.rich_codec, b.rich_ir_blob
     FROM items i LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE account_id = ?1 AND ${MAY_USE_EMOJI_SQL} AND id NOT LIKE 'msg-local-%'
       AND created_at >= coalesce((SELECT created_at FROM items WHERE account_id = ?1
         ORDER BY created_at DESC LIMIT 1 OFFSET ?2 + (
           SELECT count(*) FROM items WHERE id GLOB 'msg-local-*' AND +account_id = ?1)), 0)
     ORDER BY created_at DESC`,
    accountId,
    COUNTED_MESSAGES - 1,
  );
  const byEmoji = new Map<string, number>();
  for (const emoji of rows.flatMap((row) => [...listEmojiOfMessage(row)])) {
    byEmoji.set(emoji, (byEmoji.get(emoji) ?? 0) + 1);
  }
  countByAccount.set(accountId, { countedAtMs: Date.now(), byEmoji });
  return byEmoji;
}

/**
 * Lists the emoji the person has used, most used first. Standard ones count over all chat accounts,
 * and those a workspace made only in that workspace.
 */
export function listUsedEmoji(db: DatabaseSync, accountId: string): ReadonlyArray<string> {
  const accounts = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM accounts WHERE enabled = 1 AND source IN (${CHAT_SOURCES_SQL})`,
  );
  const ownNames = new Set(listOwnEmoji(db, accountId).names);
  const total = new Map<string, number>();
  for (const { id } of accounts) {
    for (const [emoji, count] of countEmoji(db, id)) {
      const ownName = OWN_EMOJI.exec(emoji)?.[1];
      const isUsableHere = ownName === undefined || (id === accountId && ownNames.has(ownName));
      if (isUsableHere) total.set(emoji, (total.get(emoji) ?? 0) + count);
    }
  }
  return [...total].toSorted(([, a], [, b]) => b - a).map(([emoji]) => emoji);
}

/** Lists the few emoji to offer first as a reaction. */
export function listMostUsedEmoji(
  db: DatabaseSync,
  accountId: string,
  canReactWith: (emoji: string) => boolean,
): ReadonlyArray<string> {
  const used = listUsedEmoji(db, accountId);
  return [...new Set([...used, ...FAVOURITES])].filter(canReactWith).slice(0, SHOWN);
}
