import { readStoredText, storeText } from "../ui/behaviour/storedPreference.ts";

export interface PaneLimits {
  readonly least: number;
  readonly most: number;
}

interface PaneSize extends PaneLimits {
  readonly storageKey: string;
  /** The only element that is styled again while the pane is dragged. */
  readonly selector: string;
  /** Holds the chosen width for the styles, which have the usual one and the room in the window. */
  readonly property: string;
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
    least: 196,
    most: 300,
  },
};

const PANES = ["sidebar", "list", "side", "event", "day", "settings"] as const;
const chosenWidths = new CSSStyleSheet();

function findRule(pane: PaneId): CSSStyleRule | undefined {
  const rule = chosenWidths.cssRules[PANES.indexOf(pane)];
  return rule instanceof CSSStyleRule ? rule : undefined;
}

function keepWithin({ least, most }: PaneLimits, width: number): number {
  return Math.max(least, Math.min(most, Math.round(width)));
}

function setPaneWidth(pane: PaneId, width: number): void {
  findRule(pane)?.style.setProperty(PANE_SIZES[pane].property, `${String(width)}px`);
}

/** How small and how wide the window lets a pane be right now. The styles hold those limits. */
export function measurePaneLimits(pane: PaneId, element: HTMLElement): PaneLimits {
  const { property, least, most } = PANE_SIZES[pane];
  const style = findRule(pane)?.style;
  const chosen = style?.getPropertyValue(property) ?? "";
  setPaneWidth(pane, least);
  const leastShown = element.offsetWidth;
  setPaneWidth(pane, most);
  const mostShown = element.offsetWidth;
  style?.setProperty(property, chosen);
  return { least: leastShown, most: mostShown };
}

/** Gives a pane another width within its limits, and remembers it when the pane moved. */
export function choosePaneWidth(
  pane: PaneId,
  width: number,
  limits: PaneLimits,
  element: HTMLElement,
): void {
  const next = keepWithin(limits, width);
  if (next === element.offsetWidth) return;
  setPaneWidth(pane, next);
  storeText(PANE_SIZES[pane].storageKey, String(next));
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
    if (Number.isFinite(width) && width > 0) {
      setPaneWidth(pane, keepWithin(PANE_SIZES[pane], width));
    }
  }
}
