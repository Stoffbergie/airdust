// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";

import type { StoreDb } from "../store/StoreDb.ts";
import type { TableReads } from "../store/TableChanges.ts";

const MINUTE_MS = 60_000;

interface LastRead {
  readonly stamp: string;
  readonly reads: TableReads;
}

const lastReads = new WeakMap<StoreDb, Map<string, LastRead>>();

/** Changes whenever one of these SQLite databases was written to. */
export function readDatabaseStamp(paths: ReadonlyArray<string>): string {
  return paths
    .flatMap((path) => [path, `${path}-wal`])
    .map(readFileStamp)
    .join("|");
}

function readFileStamp(path: string): string {
  try {
    const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
    return stat === undefined ? "none" : `${String(stat.mtimeMs)}:${String(stat.size)}`;
  } catch {
    return "unreadable";
  }
}

/**
 * Brings the store in line with a source, unless neither the source nor what is stored about it
 * changed since the last time. Does so once a minute anyway, for what depends on the time.
 */
export function syncWhenChanged(
  store: StoreDb,
  source: { readonly name: string; readonly databases: ReadonlyArray<string> },
  sync: () => void,
): void {
  const minute = Math.floor(Date.now() / MINUTE_MS);
  const stamp = `${String(minute)} ${readDatabaseStamp(source.databases)}`;
  const known = lastReads.get(store) ?? new Map<string, LastRead>();
  lastReads.set(store, known);
  const last = known.get(source.name);
  if (last?.stamp === stamp && store.tableChanges.isUnchanged(last.reads)) return;
  known.delete(source.name);
  const { reads } = store.tableChanges.record(sync);
  known.set(source.name, { stamp, reads });
}
