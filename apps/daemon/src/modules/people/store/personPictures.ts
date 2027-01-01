// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { DAY_MS, sqlAll, sqlGet } from "../../../store/queryRows.ts";

/** A small picture whose bytes were checked to be one. */
export interface PersonPicture {
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

const READ_AGAIN_AFTER_MS = 7 * DAY_MS;
const ASK_AGAIN_AFTER_MS = DAY_MS;
const DELETED_AFTER_MS = 30 * DAY_MS;
const MAX_PEOPLE_PER_ACCOUNT = 3500;

/** Keeps the pictures of the person's own accounts, whatever id their messages were stored under. */
export const SELF_PERSON = "self";

/** Teams sends some people as an address that ends in their id. */
export function toPersonKey(subjectId: string): string {
  return subjectId.slice(subjectId.lastIndexOf("/") + 1).toLowerCase();
}

/** Finds the local address of someone's picture. The same person in another account is not them. */
export type FindPictureUrl = (accountId: string, subjectId: string) => string | undefined;

function toPictureUrl(pictureId: string): string {
  return `/api/person-picture?id=${pictureId}`;
}

/** Reads who has a picture all at once, for a list with many people. */
export function readPictureUrls(db: DatabaseSync): FindPictureUrl {
  const rows = sqlAll<{
    readonly account_id: string;
    readonly person_key: string;
    readonly picture_id: string;
  }>(
    db,
    `SELECT account_id, person_key, picture_id FROM person_pictures WHERE picture_id IS NOT NULL`,
  );
  const urls = new Map(
    rows.map((row) => [`${row.account_id} ${row.person_key}`, toPictureUrl(row.picture_id)]),
  );
  return (accountId, subjectId) => urls.get(`${accountId} ${toPersonKey(subjectId)}`);
}

/** Reads the local address of one person's picture. */
export function readPersonPictureUrl(
  db: DatabaseSync,
  accountId: string,
  subjectId: string,
): string | undefined {
  const row = sqlGet<{ readonly picture_id: string | null }>(
    db,
    `SELECT picture_id FROM person_pictures WHERE account_id = ? AND person_key = ?`,
    accountId,
    toPersonKey(subjectId),
  );
  const pictureId = row?.picture_id ?? undefined;
  return pictureId && toPictureUrl(pictureId);
}

/** Finds a picture of the person themselves, first from the account with this address. */
export function readOwnPictureUrl(db: DatabaseSync, address: string): string | undefined {
  const row = sqlGet<{ readonly picture_id: string }>(
    db,
    `SELECT picture_id FROM person_pictures JOIN accounts ON accounts.id = account_id
     WHERE person_key = ? AND picture_id IS NOT NULL AND enabled = 1
     ORDER BY lower(address) = lower(?) DESC, source = 'teams' DESC, account_id LIMIT 1`,
    SELF_PERSON,
    address,
  );
  return row && toPictureUrl(row.picture_id);
}

/** Finds pictures for a list, reading them all at once unless only a few of its rows are read. */
export function findPicturesFor(
  db: DatabaseSync,
  rowIds: ReadonlyArray<string> | undefined,
): FindPictureUrl {
  if (rowIds === undefined) return readPictureUrls(db);
  return (accountId, subjectId) => readPersonPictureUrl(db, accountId, subjectId);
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
 * Stores someone's picture, or that there is none, and returns whether they look different now.
 * Does nothing once the account is off or gone.
 */
export function savePersonPicture(
  db: DatabaseSync,
  person: { readonly accountId: string; readonly personKey: string },
  picture: PersonPicture | undefined,
): boolean {
  const { accountId, personKey } = person;
  const urlBefore = readPersonPictureUrl(db, accountId, personKey);
  const hash = NodeCrypto.createHash("sha256").update(JSON.stringify([accountId, personKey]));
  const pictureId = picture && hash.update(picture.bytes).digest("hex");
  db.prepare(
    `INSERT OR REPLACE INTO person_pictures(account_id, person_key, picture_id, content_type, bytes, read_at)
     SELECT id, ?, ?, ?, ?, ? FROM accounts WHERE id = ? AND enabled = 1`,
  ).run(
    personKey,
    pictureId ?? null,
    picture?.contentType ?? null,
    picture?.bytes ?? null,
    Date.now(),
    accountId,
  );
  return readPersonPictureUrl(db, accountId, personKey) !== urlBefore;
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
