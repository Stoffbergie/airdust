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

export type PaneId = "sidebar" | "list" | "side" | "event" | "day" | "settings";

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
  day: {
    storageKey: "airdust.event-day-width",
    selector: ".airdust-side-dialog",
    property: "--chosen-day",
    least: 240,
    most: 440,
  },
  settings: {
    storageKey: "airdust.settings-nav-width",
    selector: ".airdust-settings",
    property: "--chosen-settings",
    least: 160,
    most: 300,
  },
};

const PANES = ["sidebar", "list", "side", "event", "day", "settings"] as const;
const chosenWidths = new CSSStyleSheet();

function findRule(pane: PaneId): CSSStyleRule | undefined {
  const rule = chosenWidths.cssRules[PANES.indexOf(pane)];
  return rule instanceof CSSStyleRule ? rule : undefined;
}

function setPaneWidth(pane: PaneId, width: number): void {
  const { property, least, most } = PANE_SIZES[pane];
  const next = Math.max(least, Math.min(most, Math.round(width)));
  findRule(pane)?.style.setProperty(property, `${String(next)}px`);
}

/** Gives a pane another width, as far as it and the window allow, and remembers what it became. */
export function choosePaneWidth(pane: PaneId, width: number, element: HTMLElement): void {
  setPaneWidth(pane, width);
  const shown = element.offsetWidth;
  setPaneWidth(pane, shown);
  storeText(PANE_SIZES[pane].storageKey, String(shown));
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
