// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { DAY_MS, sqlAll, sqlGet } from "./queryRows.ts";

/** A small picture whose bytes were checked to be one. */
export interface PersonPicture {
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

const READ_AGAIN_AFTER_MS = 7 * DAY_MS;
const ASK_AGAIN_AFTER_MS = DAY_MS;
const DELETED_AFTER_MS = 30 * DAY_MS;
const MAX_PEOPLE_PER_ACCOUNT = 1500;
/** Teams sends one and the same picture for everybody who has none. */
const STAND_IN_FROM_PEOPLE = 3;

/** Keeps the pictures of the person's own accounts, whatever id their messages were stored under. */
export const SELF_PERSON = "self";

function hashOf(content: string | Uint8Array): string {
  return NodeCrypto.createHash("sha256").update(content).digest("hex");
}

/** Teams sends some people as an address that ends in their id. */
export function toPersonKey(subjectId: string): string {
  return subjectId.slice(subjectId.lastIndexOf("/") + 1).toLowerCase();
}

function readStoredPictureId(
  db: DatabaseSync,
  accountId: string,
  personKey: string,
): string | undefined {
  const row = sqlGet<{ readonly picture_id: string | null }>(
    db,
    `SELECT picture_id FROM person_pictures WHERE account_id = ? AND person_key = ?`,
    accountId,
    personKey,
  );
  return row?.picture_id ?? undefined;
}

/**
 * Reads the local address of someone's picture, unless several people in one account have that very
 * same one. The same person in another account is not them.
 */
export function readPersonPictureUrl(
  db: DatabaseSync,
  accountId: string,
  subjectId: string,
): string | undefined {
  const row = sqlGet<{ readonly picture_id: string | null }>(
    db,
    `SELECT picture_id FROM person_pictures p WHERE account_id = ? AND person_key = ?
       AND NOT EXISTS (SELECT 1 FROM person_pictures WHERE content_hash = p.content_hash
                       GROUP BY account_id HAVING count(*) >= ${String(STAND_IN_FROM_PEOPLE)})`,
    accountId,
    toPersonKey(subjectId),
  );
  const pictureId = row?.picture_id ?? undefined;
  return pictureId && `/api/person-picture?id=${pictureId}`;
}

/** Reads a picture by the id in its local address. */
export function readPersonPicture(db: DatabaseSync, pictureId: string): PersonPicture | undefined {
  return sqlGet<PersonPicture>(
    db,
    `SELECT content_type AS contentType, bytes FROM person_pictures WHERE picture_id = ?`,
    pictureId,
  );
}

/** Lists who in an account was asked about recently enough to leave alone, picture or not. */
export function listFreshPeople(db: DatabaseSync, accountId: string): ReadonlySet<string> {
  const now = Date.now();
  const rows = sqlAll<{ readonly person_key: string }>(
    db,
    `SELECT person_key FROM person_pictures
     WHERE account_id = ? AND read_at > CASE WHEN picture_id IS NULL THEN ? ELSE ? END`,
    accountId,
    now - ASK_AGAIN_AFTER_MS,
    now - READ_AGAIN_AFTER_MS,
  );
  return new Set(rows.map((row) => row.person_key));
}

/**
 * Stores someone's picture, or that there is none, and returns whether that is news. Does nothing
 * once the account is off or gone.
 */
export function savePersonPicture(
  db: DatabaseSync,
  person: { readonly accountId: string; readonly personKey: string },
  picture: PersonPicture | undefined,
): boolean {
  const { accountId, personKey } = person;
  const pictureIdBefore = readStoredPictureId(db, accountId, personKey);
  const contentHash = picture && hashOf(picture.bytes);
  const pictureId = contentHash && hashOf(JSON.stringify([accountId, personKey, contentHash]));
  db.prepare(
    `INSERT OR REPLACE INTO person_pictures(account_id, person_key, picture_id, content_type, bytes, content_hash, read_at)
     SELECT id, ?, ?, ?, ?, ?, ? FROM accounts WHERE id = ? AND enabled = 1`,
  ).run(
    personKey,
    pictureId ?? null,
    picture?.contentType ?? null,
    picture?.bytes ?? null,
    contentHash ?? null,
    Date.now(),
    accountId,
  );
  return readStoredPictureId(db, accountId, personKey) !== pictureIdBefore;
}

/**
 * Deletes pictures nobody needed for a month, and the oldest ones of an account with too many.
 * Returns whether there were any.
 */
export function deleteOldPersonPictures(db: DatabaseSync, accountId: string): boolean {
  const { changes } = db
    .prepare(
      `DELETE FROM person_pictures WHERE read_at < ?1 OR (account_id = ?2 AND person_key NOT IN (
       SELECT person_key FROM person_pictures WHERE account_id = ?2
       ORDER BY read_at DESC LIMIT ${String(MAX_PEOPLE_PER_ACCOUNT)}))`,
    )
    .run(Date.now() - DELETED_AFTER_MS, accountId);
  return Number(changes) > 0;
}
