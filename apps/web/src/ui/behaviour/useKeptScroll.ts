import { type RefCallback, useCallback, useState } from "react";

interface ListPlace {
  readonly scrollTop: number;
  readonly topRowId: string | undefined;
  readonly hiddenPixels: number;
}

const places = new Map<string, ListPlace>();

function listRows(list: HTMLElement): Array<HTMLElement> {
  return [...list.querySelectorAll<HTMLElement>("[data-row-id]")];
}

function readPlace(list: HTMLElement): ListPlace {
  const { top } = list.getBoundingClientRect();
  const topRow = listRows(list).find((row) => row.getBoundingClientRect().bottom > top);
  const rowTop = topRow?.getBoundingClientRect().top ?? top;
  const topRowId = topRow?.dataset["rowId"];
  return { scrollTop: list.scrollTop, topRowId, hiddenPixels: top - rowTop };
}

/** Tells where a row is that may not be rendered, in pixels from the top of the list. */
type FindRowTop = (rowId: string) => number | undefined;

function measureRowTop(list: HTMLElement, rowId: string): number | undefined {
  const row = listRows(list).find((candidate) => candidate.dataset["rowId"] === rowId);
  if (row === undefined) return undefined;
  return list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top;
}

function restorePlace(list: HTMLElement, place: ListPlace, findRowTop?: FindRowTop): void {
  const { scrollTop, topRowId, hiddenPixels } = place;
  if (scrollTop === 0) return;
  const rowTop =
    topRowId === undefined ? undefined : (findRowTop?.(topRowId) ?? measureRowTop(list, topRowId));
  list.scrollTop = rowTop === undefined ? scrollTop : rowTop + hiddenPixels;
}

/** Shows the picked one of a row or list of choices, as the ref of the element around them. */
export function showPicked(choices: HTMLElement | null): void {
  choices
    ?.querySelector('[aria-current="true"]')
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Makes a list start at its picked row, for one opened from another section. */
export function forgetKeptScroll(list: string): void {
  places.delete(list);
}

/**
 * Puts a list back at the row that was at its top when its section was last open, also when rows
 * were added above it since. Each row needs a `data-row-id`. A list that only renders the rows in
 * view tells where the others are.
 */
export function useKeptScroll(list: string, findRowTop?: FindRowTop): RefCallback<HTMLElement> {
  const [findFirstRowTop] = useState(() => findRowTop);
  return useCallback(
    (element: HTMLElement | null) => {
      if (element === null) return undefined;
      const place = places.get(list);
      if (place === undefined) showPicked(element);
      else restorePlace(element, place, findFirstRowTop);
      return () => {
        places.set(list, readPlace(element));
      };
    },
    [list, findFirstRowTop],
  );
}
