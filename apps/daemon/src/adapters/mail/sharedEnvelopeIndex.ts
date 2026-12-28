import { DatabaseSync } from "node:sqlite";

let sharedIndexes: Map<string, DatabaseSync> | undefined;

/** Has everything that `read` looks up in Apple Mail's index go through one opened index. */
export function shareEnvelopeIndex<T>(read: () => T): T {
  if (sharedIndexes !== undefined) return read();
  const opened = new Map<string, DatabaseSync>();
  sharedIndexes = opened;
  try {
    return read();
  } finally {
    sharedIndexes = undefined;
    for (const db of opened.values()) db.close();
  }
}

/** Opens Apple Mail's index read-only for the duration of `read`, or uses the shared one. */
export function withEnvelopeIndex<T>(
  indexPath: string,
  read: (db: DatabaseSync) => T,
  lockWaitMs = 2000,
): T {
  if (sharedIndexes !== undefined) {
    const shared =
      sharedIndexes.get(indexPath) ??
      new DatabaseSync(indexPath, { readOnly: true, timeout: lockWaitMs });
    sharedIndexes.set(indexPath, shared);
    return read(shared);
  }
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: lockWaitMs });
  try {
    return read(db);
  } finally {
    db.close();
  }
}
