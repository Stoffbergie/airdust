import type { DatabaseSync } from "node:sqlite";

import type { OwnEmojiList } from "@airdust/contracts";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { PersonPicture } from "../../people/store/personPictures.ts";

/** An emoji people of a workspace made themselves. */
export interface OwnEmoji {
  readonly name: string;
  /** The public address of its picture, or what Teams calls the emoji, as `name;id`. */
  readonly pictureUrl: string;
}

function hashCatalog(
  rows: ReadonlyArray<{ readonly name: string; readonly picture_url: string }>,
): string {
  let hash = 0x811c9dc5;
  for (const { name, picture_url } of rows) {
    const entry = `${name}=${picture_url}\n`;
    for (let i = 0; i < entry.length; i += 1) {
      hash = Math.imul(hash ^ entry.charCodeAt(i), 0x01000193);
    }
  }
  return (hash >>> 0).toString(36);
}

/** Lists every emoji known of one workspace, with where its picture is. */
export function listOwnEmojiPictures(db: DatabaseSync, accountId: string): ReadonlyArray<OwnEmoji> {
  return sqlAll<OwnEmoji>(
    db,
    `SELECT name, picture_url AS pictureUrl FROM own_emoji WHERE account_id = ?`,
    accountId,
  );
}

/** Lists the emoji of one workspace. Nothing is left of them while its account is off. */
export function listOwnEmoji(
  db: DatabaseSync,
  accountId: string,
): Pick<OwnEmojiList, "workspace" | "names" | "version"> {
  const account = sqlGet<{ readonly label: string }>(
    db,
    `SELECT label FROM accounts WHERE id = ? AND enabled = 1`,
    accountId,
  );
  if (account === undefined) return { workspace: "", names: [], version: "0" };
  const rows = sqlAll<{ readonly name: string; readonly picture_url: string }>(
    db,
    `SELECT name, picture_url FROM own_emoji WHERE account_id = ? ORDER BY name`,
    accountId,
  );
  return {
    workspace: account.label,
    names: rows.map(({ name }) => name),
    version: hashCatalog(rows),
  };
}

/** Stores emoji next to those that are known already, and returns whether the catalog changed. */
export function addOwnEmoji(
  db: DatabaseSync,
  accountId: string,
  emoji: ReadonlyArray<OwnEmoji>,
): boolean {
  const save = db.prepare(
    `INSERT INTO own_emoji(account_id, name, picture_url)
     SELECT id, ?, ? FROM accounts WHERE id = ?
     ON CONFLICT(account_id, name) DO UPDATE
     SET picture_url = excluded.picture_url, content_type = NULL, bytes = NULL
     WHERE picture_url != excluded.picture_url`,
  );
  const saved = emoji.map(({ name, pictureUrl }) => save.run(name, pictureUrl, accountId));
  return saved.some(({ changes }) => Number(changes) > 0);
}

/** Stores which emoji a workspace has now, and returns whether the catalog changed. */
export function saveOwnEmoji(
  store: StoreDb,
  accountId: string,
  emoji: ReadonlyArray<OwnEmoji>,
): boolean {
  let changed = false;
  store.transaction(() => {
    const names = JSON.stringify(emoji.map(({ name }) => name));
    const removed = store.db
      .prepare(
        `DELETE FROM own_emoji
         WHERE account_id = ? AND name NOT IN (SELECT value FROM json_each(?))`,
      )
      .run(accountId, names);
    if (Number(removed.changes) > 0) changed = true;
    if (addOwnEmoji(store.db, accountId, emoji)) changed = true;
  });
  return changed;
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
