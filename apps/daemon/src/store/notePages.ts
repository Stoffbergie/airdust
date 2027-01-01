import type { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "./queryRows.ts";

/** Where a page stands: the page it is inside of, and its number among the pages there. */
interface PagePlace {
  /** Null for a page that is not inside another one. */
  readonly parentId: string | null;
  /** Null for a page that nobody moved, which stands above the others, the newest first. */
  readonly position: number | null;
}

/** Finds the place of a new page: the last one in its parent, or the first one at the top. */
export function findNewPlace(db: DatabaseSync, parentId: string | undefined): PagePlace {
  const parent = sqlGet<{ readonly next_position: number }>(
    db,
    `SELECT (SELECT coalesce(max(position), -1) + 1 FROM own_notes WHERE parent_id = parent.id)
       AS next_position
     FROM own_notes parent WHERE parent.id = ? AND parent.deleted_at IS NULL`,
    parentId ?? null,
  );
  return parent === undefined || parentId === undefined
    ? { parentId: null, position: null }
    : { parentId, position: parent.next_position };
}

/**
 * Lists the pages inside a page, also those further down. `deletedAt` is null for the pages that
 * are there, or the moment at which they were deleted together.
 */
export function listPagesInside(
  db: DatabaseSync,
  noteId: string,
  deletedAt: number | null,
): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    db,
    `WITH RECURSIVE inside(id) AS (
       SELECT ?
       UNION
       SELECT page.id FROM own_notes page JOIN inside ON page.parent_id = inside.id
       WHERE page.deleted_at IS ?
     )
     SELECT id FROM inside WHERE id <> ?`,
    noteId,
    deletedAt,
    noteId,
  ).map(({ id }) => id);
}

/** Tells whether a page has any page inside it that is not deleted. */
export function hasPagesInside(db: DatabaseSync, noteId: string): boolean {
  return listPagesInside(db, noteId, null).length > 0;
}
