import { readStoredText, storeText } from "./storedPreference.ts";

interface PaneSize {
  readonly storageKey: string;
  /** The only element that is styled again while the pane is dragged. */
  readonly selector: string;
  /** Holds the chosen width for the styles, which have the usual one and the room in the window. */
  readonly property: string;
  readonly least: number;
  readonly most: number;
}

export type PaneId = "sidebar" | "list" | "side" | "event";

/** The panes with a divider to drag. Every list has one width, and so has every pane at the side. */
export const PANE_SIZES: Readonly<Record<PaneId, PaneSize>> = {
  sidebar: {
    storageKey: "airdust.sidebar-width",
    selector: ".airdust-window",
    property: "--chosen-sidebar",
    least: 168,
    most: 320,
  },
  list: {
    storageKey: "airdust.list-width",
    selector: ".airdust-window",
    property: "--chosen-list",
    least: 240,
    most: 520,
  },
  side: {
    storageKey: "airdust.side-width",
    selector: ".airdust-side-pane",
    property: "--chosen-side",
    least: 300,
    most: 720,
  },
  event: {
    storageKey: "airdust.calendarDrawerWidth",
    selector: ".airdust-side-drawer",
    property: "--chosen-event",
    least: 300,
    most: 720,
  },
};

const PANES = ["sidebar", "list", "side", "event"] as const;
const chosenWidths = new CSSStyleSheet();

function findRule(pane: PaneId): CSSStyleRule | undefined {
  const rule = chosenWidths.cssRules[PANES.indexOf(pane)];
  return rule instanceof CSSStyleRule ? rule : undefined;
}

/** Gives a pane another width, within what is sensible for it, and tells which. */
export function setPaneWidth(pane: PaneId, width: number): number {
  const { property, least, most } = PANE_SIZES[pane];
  const next = Math.max(least, Math.min(most, Math.round(width)));
  findRule(pane)?.style.setProperty(property, `${String(next)}px`);
  return next;
}

export function storePaneWidth(pane: PaneId, width: number): void {
  storeText(PANE_SIZES[pane].storageKey, String(width));
}

/** Goes back to the usual width. */
export function resetPaneWidth(pane: PaneId): void {
  const { property, storageKey } = PANE_SIZES[pane];
  findRule(pane)?.style.removeProperty(property);
  storeText(storageKey, "");
}

/** Brings back the chosen widths. Call it before the first render, so no pane jumps. */
export function restorePaneWidths(): void {
  document.adoptedStyleSheets.push(chosenWidths);
  for (const pane of PANES) {
    chosenWidths.insertRule(`${PANE_SIZES[pane].selector} {}`, chosenWidths.cssRules.length);
    const width = Number(readStoredText(PANE_SIZES[pane].storageKey) ?? "");
    if (Number.isFinite(width) && width > 0) setPaneWidth(pane, width);
  }
}
