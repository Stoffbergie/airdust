import type { NoteSummaryView } from "../workspaceTypes.ts";

/** A note in the list: a page made in Airdust, at its place in the tree, or one of Apple Notes. */
export interface PageRow extends NoteSummaryView {
  readonly group: "Pages" | "From Apple Notes";
  /** How many pages this one is inside of. */
  readonly depth: number;
}

function groupByParent(
  pages: ReadonlyArray<NoteSummaryView>,
): ReadonlyMap<string | undefined, ReadonlyArray<NoteSummaryView>> {
  const ids = new Set(pages.map(({ id }) => id));
  const sorted = pages.toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return Map.groupBy(sorted, ({ parentId }) =>
    parentId !== undefined && ids.has(parentId) ? parentId : undefined,
  );
}

/** Lists the pages with the ones inside them right below, and then the notes of Apple Notes. */
export function listPageRows(notes: ReadonlyArray<NoteSummaryView>): ReadonlyArray<PageRow> {
  const byParent = groupByParent(notes.filter(({ isOwn }) => isOwn));
  const listInside = (parentId: string | undefined, depth: number): ReadonlyArray<PageRow> =>
    (byParent.get(parentId) ?? []).flatMap((page) => [
      { ...page, group: "Pages", depth },
      ...listInside(page.id, depth + 1),
    ]);
  const appleNotes = notes
    .filter(({ isOwn }) => !isOwn)
    .map((note): PageRow => ({ ...note, group: "From Apple Notes", depth: 0 }));
  return [...listInside(undefined, 0), ...appleNotes];
}

/**
 * Finds what to open once a page is deleted, with the pages inside it: the next one, or else the
 * one above.
 */
export function findPageAfter(rows: ReadonlyArray<PageRow>, index: number): PageRow | undefined {
  const deleted = rows[index];
  if (deleted === undefined) return undefined;
  const next = rows.find(
    (row, place) => place > index && (row.group !== deleted.group || row.depth <= deleted.depth),
  );
  return next ?? rows[index - 1];
}
