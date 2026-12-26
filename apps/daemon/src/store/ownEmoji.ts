import type { DatabaseSync } from "node:sqlite";

import type { OwnEmojiList } from "@airdust/contracts";

import type { PersonPicture } from "./personPictures.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** An emoji people of a workspace made themselves. */
export interface OwnEmoji {
  readonly name: string;
  /** The public address of its picture. */
  readonly pictureUrl: string;
}

/** Lists the emoji of one workspace. Nothing is left of them while its account is off. */
export function listOwnEmoji(
  db: DatabaseSync,
  accountId: string,
): Pick<OwnEmojiList, "workspace" | "names"> {
  const account = sqlGet<{ readonly label: string }>(
    db,
    `SELECT label FROM accounts WHERE id = ? AND enabled = 1`,
    accountId,
  );
  if (account === undefined) return { workspace: "", names: [] };
  const rows = sqlAll<{ readonly name: string }>(
    db,
    `SELECT name FROM own_emoji WHERE account_id = ? ORDER BY name`,
    accountId,
  );
  return { workspace: account.label, names: rows.map(({ name }) => name) };
}

/** Stores which emoji a workspace has now, and keeps the pictures that are still the same. */
export function saveOwnEmoji(
  store: StoreDb,
  accountId: string,
  emoji: ReadonlyArray<OwnEmoji>,
): void {
  store.transaction(() => {
    const names = JSON.stringify(emoji.map(({ name }) => name));
    store.db
      .prepare(
        `DELETE FROM own_emoji
         WHERE account_id = ? AND name NOT IN (SELECT value FROM json_each(?))`,
      )
      .run(accountId, names);
    const save = store.db.prepare(
      `INSERT INTO own_emoji(account_id, name, picture_url)
       SELECT id, ?, ? FROM accounts WHERE id = ?
       ON CONFLICT(account_id, name) DO UPDATE
       SET picture_url = excluded.picture_url, content_type = NULL, bytes = NULL
       WHERE picture_url != excluded.picture_url`,
    );
    for (const { name, pictureUrl } of emoji) save.run(name, pictureUrl, accountId);
  });
}

/** An emoji with its picture, once that was read. */
interface StoredOwnEmoji {
  readonly pictureUrl: string;
  readonly contentType: string | null;
  readonly bytes: Uint8Array | null;
}

export function findOwnEmoji(
  db: DatabaseSync,
  accountId: string,
  name: string,
): StoredOwnEmoji | undefined {
  return sqlGet<StoredOwnEmoji>(
    db,
    `SELECT picture_url AS pictureUrl, content_type AS contentType, bytes FROM own_emoji
     WHERE name = ? AND account_id = (SELECT id FROM accounts WHERE id = ? AND enabled = 1)`,
    name,
    accountId,
  );
}

export function saveOwnEmojiPicture(
  db: DatabaseSync,
  { accountId, pictureUrl }: { readonly accountId: string; readonly pictureUrl: string },
  { contentType, bytes }: PersonPicture,
): void {
  db.prepare(
    `UPDATE own_emoji SET content_type = ?, bytes = ? WHERE account_id = ? AND picture_url = ?`,
  ).run(contentType, bytes, accountId, pictureUrl);
}
