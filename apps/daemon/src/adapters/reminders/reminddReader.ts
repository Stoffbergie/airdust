// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { parseJsonSafe, sqlAll } from "../../store/queryRows.ts";
import type { ReminderDue } from "../../store/reminderDue.ts";

/** Reminder read read-only from the stores Apple Reminders keeps per account. */
export interface ReminddRecord {
  readonly id: string;
  readonly listKey: string;
  readonly listName: string;
  readonly sectionName: string | undefined;
  readonly title: string;
  readonly notes: string;
  readonly tags: ReadonlyArray<string>;
  readonly due: ReminderDue | undefined;
  readonly createdAtMs: number;
  readonly flagged: boolean;
  readonly completed: boolean;
  readonly completedAtMs: number | undefined;
}

/** A list in Apple Reminders, including empty lists. */
export interface ReminddList {
  readonly key: string;
  readonly name: string;
  readonly accountName?: string | undefined;
}

/** Reminders of every store that could be read. */
export interface RemindersReadout {
  readonly lists: ReadonlyArray<ReminddList>;
  readonly reminders: ReadonlyArray<ReminddRecord>;
  /** Every finished reminder that is still there, as `reminders` only has the newest of them. */
  readonly finishedIds: ReadonlySet<string>;
  /** Every list in those stores, deleted ones too. Reminders of other lists may still exist. */
  readonly listKeys: ReadonlySet<string>;
  /** Why the first unreadable store could not be read. */
  readonly readError: Error | undefined;
}

interface ReminderRow {
  readonly pk: number;
  readonly listPk: number;
  readonly id: string;
  readonly listKey: string;
  readonly listName: string;
  readonly title: string;
  readonly notes: string;
  readonly dueSec: number | null;
  readonly createdSec: number;
  readonly isAllDay: number;
  readonly flagged: number;
  readonly completed: number;
  readonly completedSec: number | null;
}

interface SectionMembership {
  readonly memberID?: string;
  readonly groupID?: string;
  readonly modifiedOn?: number;
  readonly isObsolete?: boolean;
}

const MAX_COMPLETED = 500;
const CORE_DATA_EPOCH_MS = Date.UTC(2001, 0, 1);

/** Where Apple Reminders keeps one store per account. */
export const DEFAULT_REMINDERS_DIR = NodePath.join(
  NodeOS.homedir(),
  "Library",
  "Group Containers",
  "group.com.apple.reminders",
  "Container_v1",
  "Stores",
);

function fromCoreDataSeconds(seconds: number): number {
  return CORE_DATA_EPOCH_MS + Math.round(seconds * 1000);
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  return (
    db.prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`).get(table, column) !== undefined
  );
}

const MADE_UP_ID_RE = /\.sqlite:\d+$/;

/** Whether Apple gave a reminder no id, so that Airdust made one up and cannot find it by that. */
export function isMadeUpReminderId(reminderId: string): boolean {
  return MADE_UP_ID_RE.test(reminderId);
}

/** Lists reminders the way the Reminders app does, without those of deleted lists or accounts. */
function listReminderRows(db: DatabaseSync, storeName: string): Array<ReminderRow> {
  return sqlAll<ReminderRow>(
    db,
    `SELECT r.Z_PK AS pk,
            l.Z_PK AS listPk,
            coalesce(r.ZCKIDENTIFIER, ? || ':' || r.Z_PK) AS id,
            coalesce(l.ZCKIDENTIFIER, ? || ':' || l.Z_PK) AS listKey,
            coalesce(l.ZNAME, 'Reminders') AS listName,
            coalesce(r.ZTITLE, '') AS title,
            coalesce(r.ZNOTES, '') AS notes,
            r.ZDUEDATE AS dueSec,
            coalesce(r.ZCREATIONDATE, 0) AS createdSec,
            coalesce(r.ZALLDAY, 0) AS isAllDay,
            coalesce(r.ZFLAGGED, 0) AS flagged,
            coalesce(r.ZCOMPLETED, 0) AS completed,
            r.ZCOMPLETIONDATE AS completedSec
     FROM ZREMCDREMINDER r
     JOIN ZREMCDBASELIST l ON l.Z_PK = r.ZLIST AND coalesce(l.ZMARKEDFORDELETION, 0) = 0
     WHERE coalesce(r.ZMARKEDFORDELETION, 0) = 0 AND r.ZACCOUNT IS NOT NULL
       AND (coalesce(r.ZCOMPLETED, 0) = 0 OR r.Z_PK IN (
         SELECT done.Z_PK FROM ZREMCDREMINDER done
         JOIN ZREMCDBASELIST l ON l.Z_PK = done.ZLIST AND coalesce(l.ZMARKEDFORDELETION, 0) = 0
         WHERE done.ZCOMPLETED = 1 AND done.ZACCOUNT IS NOT NULL
           AND coalesce(done.ZMARKEDFORDELETION, 0) = 0
         ORDER BY done.ZCOMPLETIONDATE DESC LIMIT ${String(MAX_COMPLETED)}
       ))`,
    storeName,
    storeName,
  );
}

function listFinishedIds(db: DatabaseSync, storeName: string): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    db,
    `SELECT coalesce(r.ZCKIDENTIFIER, ? || ':' || r.Z_PK) AS id
     FROM ZREMCDREMINDER r
     JOIN ZREMCDBASELIST l ON l.Z_PK = r.ZLIST AND coalesce(l.ZMARKEDFORDELETION, 0) = 0
     WHERE r.ZCOMPLETED = 1 AND coalesce(r.ZMARKEDFORDELETION, 0) = 0
       AND r.ZACCOUNT IS NOT NULL`,
    storeName,
  ).map(({ id }) => id);
}

function loadLists(
  db: DatabaseSync,
  storeName: string,
): {
  readonly lists: Array<ReminddList>;
  readonly listKeys: Array<string>;
} {
  const hasAccount =
    hasColumn(db, "ZREMCDBASELIST", "ZACCOUNT") && hasColumn(db, "ZREMCDACCOUNT", "ZNAME");
  const accountSelect = hasAccount ? `, a.ZNAME AS accountName` : `, NULL AS accountName`;
  const accountJoin = hasAccount ? `LEFT JOIN ZREMCDACCOUNT a ON a.Z_PK = l.ZACCOUNT` : ``;
  const rows = sqlAll<{
    readonly listKey: string;
    readonly name: string | null;
    readonly deleted: number;
    readonly accountName: string | null;
  }>(
    db,
    `SELECT coalesce(l.ZCKIDENTIFIER, ? || ':' || l.Z_PK) AS listKey,
            l.ZNAME AS name,
            coalesce(l.ZMARKEDFORDELETION, 0) AS deleted${accountSelect}
     FROM ZREMCDBASELIST l ${accountJoin}`,
    storeName,
  );
  return {
    lists: rows
      .filter((row) => row.deleted === 0 && row.name !== null && row.name.trim().length > 0)
      .map((row) => ({
        key: row.listKey,
        name: row.name!,
        accountName: row.accountName ?? undefined,
      })),
    listKeys: rows.map((row) => row.listKey),
  };
}

function loadTags(db: DatabaseSync): ReadonlyMap<number, ReadonlyArray<string>> {
  const tags = new Map<number, Array<string>>();
  if (!hasColumn(db, "ZREMCDOBJECT", "ZHASHTAGLABEL")) return tags;
  const rows = sqlAll<{ readonly reminderPk: number; readonly name: string }>(
    db,
    `SELECT o.ZREMINDER3 AS reminderPk, h.ZNAME AS name
     FROM ZREMCDOBJECT o JOIN ZREMCDHASHTAGLABEL h ON h.Z_PK = o.ZHASHTAGLABEL
     WHERE o.ZREMINDER3 IS NOT NULL AND h.ZNAME IS NOT NULL
       AND coalesce(o.ZMARKEDFORDELETION, 0) = 0
     ORDER BY o.Z_PK`,
  );
  for (const row of rows) {
    tags.set(row.reminderPk, [...(tags.get(row.reminderPk) ?? []), row.name]);
  }
  return tags;
}

function toMemberKey(listPk: number, reminderId: string): string {
  return `${String(listPk)}:${reminderId.toLowerCase()}`;
}

/** Maps the reminders of each list to their section. One that changed section keeps the newest. */
function loadSectionNames(db: DatabaseSync): ReadonlyMap<string, string> {
  const column = "ZMEMBERSHIPSOFREMINDERSINSECTIONSASDATA";
  if (!hasColumn(db, "ZREMCDBASELIST", column)) return new Map();
  const names = new Map(
    sqlAll<{ readonly id: string; readonly name: string }>(
      db,
      `SELECT ZCKIDENTIFIER AS id, ZDISPLAYNAME AS name FROM ZREMCDBASESECTION
       WHERE coalesce(ZMARKEDFORDELETION, 0) = 0 AND ZDISPLAYNAME IS NOT NULL`,
    ).map((section) => [section.id, section.name]),
  );
  const lists = sqlAll<{ readonly pk: number; readonly data: Uint8Array }>(
    db,
    `SELECT Z_PK AS pk, ${column} AS data FROM ZREMCDBASELIST
     WHERE ${column} IS NOT NULL AND coalesce(ZMARKEDFORDELETION, 0) = 0 AND Z_ENT = 3`,
  );
  const memberships = lists
    .flatMap(({ pk, data }) => {
      const text = Buffer.from(data).toString("utf8");
      const { memberships = [] } = parseJsonSafe<{
        readonly memberships?: ReadonlyArray<SectionMembership>;
      }>(text, {});
      return memberships.map((membership) => ({ ...membership, listPk: pk }));
    })
    .sort((a, b) => (a.modifiedOn ?? 0) - (b.modifiedOn ?? 0));
  const sectionNames = new Map<string, string>();
  for (const { listPk, memberID, groupID, isObsolete } of memberships) {
    if (memberID === undefined) continue;
    const memberKey = toMemberKey(listPk, memberID);
    const name = isObsolete === true ? undefined : names.get(groupID ?? "");
    if (name === undefined) sectionNames.delete(memberKey);
    else sectionNames.set(memberKey, name);
  }
  return sectionNames;
}

function readReminddStore(filePath: string): {
  readonly lists: Array<ReminddList>;
  readonly reminders: Array<ReminddRecord>;
  readonly finishedIds: ReadonlyArray<string>;
  readonly listKeys: Array<string>;
} {
  const db = new DatabaseSync(filePath, { readOnly: true, timeout: 2000 });
  try {
    if (!hasColumn(db, "ZREMCDREMINDER", "ZTITLE") || !hasColumn(db, "ZREMCDBASELIST", "ZNAME")) {
      throw new Error("The Reminders store has no reminder tables yet.");
    }
    const tags = loadTags(db);
    const sectionNames = loadSectionNames(db);
    const storeName = NodePath.basename(filePath);
    const reminders = listReminderRows(db, storeName).map((row) => ({
      id: row.id,
      listKey: row.listKey,
      listName: row.listName,
      sectionName: sectionNames.get(toMemberKey(row.listPk, row.id)),
      title: row.title,
      notes: row.notes,
      tags: tags.get(row.pk) ?? [],
      due:
        row.dueSec === null
          ? undefined
          : { dueAt: fromCoreDataSeconds(row.dueSec), isAllDay: row.isAllDay === 1 },
      createdAtMs: fromCoreDataSeconds(row.createdSec),
      flagged: row.flagged === 1,
      completed: row.completed === 1,
      completedAtMs: row.completedSec === null ? undefined : fromCoreDataSeconds(row.completedSec),
    }));
    const { lists, listKeys } = loadLists(db, storeName);
    return { lists, reminders, finishedIds: listFinishedIds(db, storeName), listKeys };
  } finally {
    db.close();
  }
}

/** Identifies the content of a reminder, to tell whether it changed since the last read. */
export function fingerprintReminder(reminder: ReminddRecord): string {
  return NodeCrypto.createHash("sha1").update(JSON.stringify(reminder)).digest("hex");
}

function listStoreFiles(storesDir: string): Array<string> {
  if (!NodeFS.existsSync(storesDir)) return [];
  return NodeFS.readdirSync(storesDir).filter((name) => /^Data-.*\.sqlite$/.test(name));
}

/** Lists the databases Apple Reminders keeps, one for each account. */
export function listReminddFiles(storesDir = DEFAULT_REMINDERS_DIR): ReadonlyArray<string> {
  return listStoreFiles(storesDir).map((file) => NodePath.join(storesDir, file));
}

/**
 * Reads reminders across all accounts. A store that cannot be read does not hide the others.
 * `undefined` when there is no store at all.
 */
export function readReminddStores(storesDir: string): RemindersReadout | undefined {
  const files = listStoreFiles(storesDir);
  if (files.length === 0) return undefined;
  const lists = new Map<string, ReminddList>();
  const reminders = new Map<string, ReminddRecord>();
  const finishedIds = new Set<string>();
  const listKeys = new Set<string>();
  let readError: Error | undefined;
  for (const file of files.sort()) {
    try {
      const store = readReminddStore(NodePath.join(storesDir, file));
      for (const list of store.lists) lists.set(list.key, list);
      for (const record of store.reminders) reminders.set(record.id, record);
      for (const id of store.finishedIds) finishedIds.add(id);
      for (const listKey of store.listKeys) listKeys.add(listKey);
    } catch (err) {
      readError ??= err instanceof Error ? err : new Error(String(err));
    }
  }
  return {
    lists: [...lists.values()],
    reminders: [...reminders.values()],
    finishedIds,
    listKeys,
    readError,
  };
}
