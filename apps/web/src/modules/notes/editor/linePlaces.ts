import { findMovingLines } from "../noteMoving.ts";
import { isLineWithoutTime } from "./lineTicks.ts";
import type { NoteWriting } from "./noteWriting.ts";

/** Where to draw something next to a line. */
export interface GripPlace {
  readonly blockId: string;
  readonly top: number;
  /** Whether the line is something to do without a time. */
  readonly canHaveTime?: boolean;
}

/** Turns a height in the window into one on the page of the note. */
export function measureTop(root: HTMLElement, clientY: number): number {
  const page = root.parentElement!;
  return clientY - page.getBoundingClientRect().top + page.scrollTop;
}

/** Finds the line at a height, or the one below it when that is between two lines. */
export function findLineAt(root: HTMLElement, clientY: number): HTMLElement | undefined {
  let low = 0;
  let high = root.children.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const isAbove = root.children[middle]!.getBoundingClientRect().bottom < clientY;
    if (isAbove) low = middle + 1;
    else high = middle;
  }
  const line = root.children[low];
  return line instanceof HTMLElement ? line : undefined;
}

/** Finds the line at a height with where its first words stand. */
export function findGripPlace(root: HTMLElement, clientY: number): GripPlace | undefined {
  const line = findLineAt(root, clientY);
  const blockId = line?.dataset["id"];
  if (line === undefined || blockId === undefined) return undefined;
  const padding = Number.parseFloat(getComputedStyle(line).paddingTop) || 0;
  return { blockId, top: measureTop(root, line.getBoundingClientRect().top) + padding };
}

/** Finds the line at a height, when it can be moved now. */
export function findHoveredGrip(
  root: HTMLElement | null,
  writing: NoteWriting | null,
  clientY: number,
): GripPlace | undefined {
  const state = writing?.editor.readState();
  if (root === null || !root.isContentEditable || state === undefined) return undefined;
  const next = findGripPlace(root, clientY);
  if (next === undefined || findMovingLines(state, next.blockId) === undefined) return undefined;
  const block = state.blocks.find(({ id }) => id === next.blockId);
  return { ...next, canHaveTime: isLineWithoutTime(block) };
}

/** Finds the place of the line the caret is in. */
export function findCaretLine(writing: NoteWriting | null): GripPlace | undefined {
  const root = document.activeElement?.closest<HTMLElement>(".note-body") ?? null;
  const blockId = writing?.editor.readState().selection.focus.blockId;
  const line = [...(root?.children ?? [])].find(
    (child) => child instanceof HTMLElement && child.dataset["id"] === blockId,
  );
  return line === undefined
    ? undefined
    : findHoveredGrip(root, writing, line.getBoundingClientRect().top + 1);
}
