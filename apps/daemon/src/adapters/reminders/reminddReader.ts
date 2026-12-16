// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Reminder metadata read read-only from `remindd` CoreData stores (`Data-*.sqlite`). */
export interface ReminddRecord {
  readonly id: string;
  readonly listKey: string;
  readonly listName: string;
  readonly title: string;
  readonly dueAtMs?: number | undefined;
  readonly flagged: boolean;
  readonly completed: boolean;
  readonly tags: ReadonlyArray<string>;
  readonly sectionName?: string | undefined;
  readonly providerRev: string;
}

const CORE_DATA_EPOCH_MS = Date.UTC(2001, 0, 1);
const DEFAULT_REMINDERS_DIR = NodePath.join(
  NodeOS.homedir(),
  "Library",
  "Group Containers",
  "group.com.apple.reminders",
  "Container_v1",
  "Stores",
);

function getTableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ readonly name: string }>;
  return new Set(rows.map((r) => r.name));
}

function buildReminddQuery(cols: ReadonlySet<string>, listCols: ReadonlySet<string>): string {
  const idExpr = cols.has("ZCKIDENTIFIER")
    ? `coalesce(r.ZCKIDENTIFIER, cast(r.Z_PK as TEXT))`
    : `cast(r.Z_PK as TEXT)`;
  const dueExpr = cols.has("ZDUEDATE") ? `r.ZDUEDATE` : `NULL`;
  const flagExpr = cols.has("ZFLAGGED") ? `coalesce(r.ZFLAGGED, 0)` : `0`;
  const compExpr = cols.has("ZCOMPLETED") ? `coalesce(r.ZCOMPLETED, 0)` : `0`;
  const tagsExpr = cols.has("ZTAGS_CSV") ? `coalesce(r.ZTAGS_CSV, '')` : `''`;
  const secExpr = cols.has("ZSECTION_NAME") ? `r.ZSECTION_NAME` : `NULL`;
  const revExpr = cols.has("Z_OPT") ? `coalesce(cast(r.Z_OPT as TEXT), '1')` : `'1'`;
  const delClause = cols.has("ZMARKEDFORDELETION")
    ? `coalesce(r.ZMARKEDFORDELETION, 0) = 0`
    : `1 = 1`;
  const listColsHas = listCols.has("ZNAME") && cols.has("ZLIST");
  const listExpr = listColsHas ? `coalesce(l.ZNAME, 'Reminders')` : `'Reminders'`;
  const joinClause = listColsHas ? `LEFT JOIN ZREMCDBASELIST l ON l.Z_PK = r.ZLIST` : ``;
  return `SELECT ${idExpr} AS id, coalesce(r.ZTITLE, '') AS title, ${listExpr} AS listName,
                 ${dueExpr} AS dueSec, ${flagExpr} AS flagged, ${compExpr} AS completed,
                 ${tagsExpr} AS tagsCsv, ${secExpr} AS sectionName, ${revExpr} AS rev
          FROM ZREMCDREMINDER r ${joinClause}
          WHERE ${delClause}
          ORDER BY completed ASC, r.Z_PK ASC LIMIT 200`;
}

function readSingleReminddFile(filePath: string): Array<ReminddRecord> {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(filePath, { readOnly: true, timeout: 2000 });
  } catch {
    return [];
  }
  try {
    const cols = getTableColumns(db, "ZREMCDREMINDER");
    if (!cols.has("ZTITLE") || !cols.has("Z_PK")) {
      return [];
    }
    const query = buildReminddQuery(cols, getTableColumns(db, "ZREMCDBASELIST"));
    const rows = db.prepare(query).all() as Array<{
      readonly id: string;
      readonly title: string;
      readonly listName: string;
      readonly dueSec: number | null;
      readonly flagged: number;
      readonly completed: number;
      readonly tagsCsv: string;
      readonly sectionName: string | null;
      readonly rev: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      listKey: row.listName.toLowerCase().replace(/\s+/g, "-"),
      listName: row.listName,
      title: row.title,
      dueAtMs: row.dueSec !== null ? CORE_DATA_EPOCH_MS + Math.round(row.dueSec * 1000) : undefined,
      flagged: row.flagged === 1,
      completed: row.completed === 1,
      tags: row.tagsCsv
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
      sectionName: row.sectionName ?? undefined,
      providerRev: row.rev,
    }));
  } catch {
    return [];
  } finally {
    db.close();
  }
}

/** Reads Apple Reminders metadata read-only across all `Data-*.sqlite` stores. */
export function readReminddStores(storesDir = DEFAULT_REMINDERS_DIR): Array<ReminddRecord> {
  let entries: Array<string>;
  try {
    if (!NodeFS.existsSync(storesDir)) return [];
    entries = NodeFS.readdirSync(storesDir);
  } catch {
    return [];
  }
  const dbFiles = entries.filter((name) => /^Data-.*\.sqlite$/.test(name)).sort();
  const records: Array<ReminddRecord> = [];
  for (const file of dbFiles) {
    records.push(...readSingleReminddFile(NodePath.join(storesDir, file)));
  }
  return records;
}
