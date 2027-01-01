import type { DatabaseSync } from "node:sqlite";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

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

function isPageThere(db: DatabaseSync, noteId: string): boolean {
  const row = sqlGet(db, `SELECT 1 FROM own_notes WHERE id = ? AND deleted_at IS NULL`, noteId);
  return row !== undefined;
}

/**
 * Tells whether a page is another one or anywhere inside it. Deleted pages in between count,
 * because they can come back.
 */
function isSameOrInside(db: DatabaseSync, noteId: string, outerId: string): boolean {
  const row = sqlGet(
    db,
    `WITH RECURSIVE above(id) AS (
       SELECT ?
       UNION
       SELECT page.parent_id FROM own_notes page JOIN above ON page.id = above.id
       WHERE page.parent_id IS NOT NULL
     )
     SELECT 1 FROM above WHERE id = ?`,
    noteId,
    outerId,
  );
  return row !== undefined;
}

/**
 * Puts a page, with the pages inside it, inside another one, or at the top without a parent. This
 * counts as a change of the page, so a blank one that was given a place is kept.
 */
export function moveOwnNote(
  store: StoreDb,
  { id, parentId }: { readonly id: string; readonly parentId?: string | undefined },
): void {
  store.transaction(() => {
    const ids = parentId === undefined ? [id] : [id, parentId];
    if (!ids.every((pageId) => isPageThere(store.db, pageId))) {
      throw new KnownFailure("This page is no longer there.");
    }
    if (parentId !== undefined && isSameOrInside(store.db, parentId, id)) {
      throw new KnownFailure("A page cannot go inside itself.");
    }
    const place = findNewPlace(store.db, parentId);
    store.db
      .prepare(
        `UPDATE own_notes SET parent_id = ?, position = ?, revision = revision + 1 WHERE id = ?`,
      )
      .run(place.parentId, place.position, id);
    store.bumpRevision();
  });
}
