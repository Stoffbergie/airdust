import { type RefCallback, useCallback } from "react";

interface ListPlace {
  readonly scrollTop: number;
  readonly topRowId: string | undefined;
  readonly hiddenPixels: number;
}

const places = new Map<string, ListPlace>();

function findRowId(row: Element | undefined): string | undefined {
  return row instanceof HTMLElement ? row.dataset["rowId"] : undefined;
}

function readPlace(list: HTMLElement): ListPlace {
  const { top } = list.getBoundingClientRect();
  const topRow = [...list.children].find((row) => row.getBoundingClientRect().bottom > top);
  const rowTop = topRow?.getBoundingClientRect().top ?? top;
  return { scrollTop: list.scrollTop, topRowId: findRowId(topRow), hiddenPixels: top - rowTop };
}

function restorePlace(list: HTMLElement, place: ListPlace): void {
  if (place.scrollTop === 0) return;
  const topRow = [...list.children].find((row) => findRowId(row) === place.topRowId);
  if (topRow === undefined) {
    list.scrollTop = place.scrollTop;
    return;
  }
  const { top } = list.getBoundingClientRect();
  list.scrollTop += topRow.getBoundingClientRect().top - top + place.hiddenPixels;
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
 * were added above it since. Each row needs a `data-row-id`.
 */
export function useKeptScroll(list: string): RefCallback<HTMLElement> {
  return useCallback(
    (element: HTMLElement | null) => {
      if (element === null) return undefined;
      const place = places.get(list);
      if (place === undefined) showPicked(element);
      else restorePlace(element, place);
      return () => {
        places.set(list, readPlace(element));
      };
    },
    [list],
  );
}
