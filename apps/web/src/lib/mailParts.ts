import { type Colour, isWhite, layOver, readColour, WHITE } from "./mailColour.ts";
import {
  findColStyle,
  isOverPaintedColumn,
  readTableColumns,
  type TableColumns,
} from "./mailTableCols.ts";

/** One element of a mail, with how it was written and what lies behind it. */
export interface MailPart {
  readonly element: HTMLElement;
  /** Changes along with the element, so it has to be read before anything is changed. */
  readonly style: CSSStyleDeclaration;
  /** How many characters it holds itself, outside the elements in it. */
  readonly textLength: number;
  readonly isInLink: boolean;
  /** Whether an ancestor hid it in a way no child can undo (`display: none`, `opacity: 0`). */
  readonly isRemoved: boolean;
  readonly isHidden: boolean;
  /** What it is faded to, together with everything around it. */
  readonly opacity: number;
  /** Whether it stands on a colour or picture of the sender, and not on the page itself. */
  readonly isOnPaint: boolean;
  /** Whether that paint is a non-white colour or picture, rather than preserved white over a col. */
  readonly isColouredPaint: boolean;
  /** The colour behind its text, unless that is a picture. */
  readonly ground: Colour | undefined;
  /** The same in the mail as it was written, on white. */
  readonly paper: Colour | undefined;
  /** What lies behind a faded layer, when opacity is below 1. */
  readonly backdrop: Colour | undefined;
  readonly paperBackdrop: Colour | undefined;
  /** Whether it is white where the page is, as mail is that never thought of another page. */
  readonly isWhitePage: boolean;
  /** Whether it lays a picture on the page. */
  readonly isPictureOnPage: boolean;
}

type Place = Pick<
  MailPart,
  | "isInLink"
  | "isRemoved"
  | "opacity"
  | "isOnPaint"
  | "isColouredPaint"
  | "ground"
  | "paper"
  | "backdrop"
  | "paperBackdrop"
>;

function readBackground(style: CSSStyleDeclaration): Colour | undefined {
  const colour = readColour(style.backgroundColor);
  return colour === undefined || colour.alpha === 0 ? undefined : colour;
}

/** Whether an element has any background but plain white. */
export function isColoured(style: CSSStyleDeclaration): boolean {
  if (style.backgroundImage !== "none") return true;
  const background = readBackground(style);
  if (background === undefined) return false;
  const { red, green, blue } = layOver(background, WHITE);
  return Math.min(red, green, blue) < WHITE.red;
}

/** Whether what is in an element stands on a colour or picture, and not on a nearly white page. */
export function isPainted(style: CSSStyleDeclaration): boolean {
  if (style.backgroundImage !== "none") return true;
  const background = readBackground(style);
  return background !== undefined && !isWhite(layOver(background, WHITE));
}

function readGround(style: CSSStyleDeclaration, behind: Colour | undefined): Colour | undefined {
  if (style.backgroundImage !== "none") return undefined;
  const background = readBackground(style);
  if (background === undefined) return behind;
  return background.alpha === 1 ? background : behind && layOver(background, behind);
}

function countOwnText(element: HTMLElement): number {
  let length = 0;
  for (const node of element.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) length += node.nodeValue?.trim().length ?? 0;
  }
  return length;
}

function isRemovedElement(style: CSSStyleDeclaration, opacity: number): boolean {
  if (style.display === "none" || opacity === 0) return true;
  return style.overflow === "hidden" && Number.parseFloat(style.maxHeight) === 0;
}

function isWhiteBackground(style: CSSStyleDeclaration): boolean {
  if (isPainted(style)) return false;
  const background = readBackground(style);
  return background !== undefined && isWhite(background);
}

function layerBackground(style: CSSStyleDeclaration, around: Place, allowStripWhite = true): Place {
  const hasWhite = isWhiteBackground(style);
  const isWhitePage = allowStripWhite && !around.isOnPaint && hasWhite;
  const painted = isPainted(style);
  const bg = readBackground(style);
  const coversWithWhite = hasWhite && (bg?.alpha ?? 0) >= 1;
  return {
    ...around,
    isOnPaint: around.isOnPaint || painted || (!allowStripWhite && hasWhite),
    isColouredPaint: coversWithWhite ? false : around.isColouredPaint || painted,
    ground: isWhitePage ? around.ground : readGround(style, around.ground),
    paper: readGround(style, around.paper),
  };
}

function layerAncestorsBetween(
  cell: HTMLTableCellElement,
  table: HTMLTableElement,
  parts: ReadonlyMap<Element | null, MailPart>,
  initial: Place,
): Place {
  const between: Array<MailPart> = [];
  for (let cur = cell.parentElement; cur !== null && cur !== table; cur = cur.parentElement) {
    const ancestor = parts.get(cur);
    if (ancestor !== undefined) between.push(ancestor);
  }
  let layered = initial;
  for (const ancestor of between.reverse()) {
    if (ancestor.style.display === "contents") continue;
    layered = layerBackground(ancestor.style, layered, ancestor.isWhitePage);
  }
  return layered;
}

function applyColumnPlace(options: {
  readonly view: Window;
  readonly element: HTMLElement;
  readonly around: Place;
  readonly parts: ReadonlyMap<Element | null, MailPart>;
  readonly colCache: Map<HTMLTableElement, TableColumns>;
}): Place {
  const { view, element, around, parts, colCache } = options;
  if (element.tagName !== "TD" && element.tagName !== "TH") return around;
  const cell = element as HTMLTableCellElement;
  const table = cell.closest("table");
  if (table === null) return around;
  const { runs, cellColumns } = readTableColumns(view, table, colCache, isPainted);
  const colIndex = cellColumns.get(cell);
  const colStack = colIndex === undefined ? undefined : findColStyle(runs, colIndex);
  if (
    colStack === undefined ||
    colStack.every((s) => !isPainted(s) && readBackground(s) === undefined)
  ) {
    return around;
  }
  const tablePart = parts.get(table);
  if (tablePart === undefined) return around;
  let withCol: Place = {
    ...around,
    isOnPaint: tablePart.isOnPaint,
    isColouredPaint: tablePart.isColouredPaint,
    ground: tablePart.ground,
    paper: tablePart.paper,
  };
  for (const colStyle of colStack) withCol = layerBackground(colStyle, withCol);
  return layerAncestorsBetween(cell, table, parts, withCol);
}

function readFade(style: CSSStyleDeclaration, around: Place) {
  const isContents = style.display === "contents";
  const ownOpacity = isContents ? 1 : Number(style.opacity);
  const opacity = around.opacity * ownOpacity;
  const startsFade = ownOpacity < 1 && around.opacity >= 1;
  const isRemoved = around.isRemoved || (!isContents && isRemovedElement(style, opacity));
  const isHidden =
    isRemoved || style.visibility === "hidden" || Number.parseFloat(style.fontSize) === 0;
  return {
    opacity,
    isRemoved,
    isHidden,
    backdrop: startsFade ? around.ground : around.backdrop,
    paperBackdrop: startsFade ? around.paper : around.paperBackdrop,
  };
}

function readPart(view: Window, element: HTMLElement, around: Place, keepWhite: boolean): MailPart {
  const style = view.getComputedStyle(element);
  const isContents = style.display === "contents";
  const fade = readFade(style, around);
  const layered = isContents ? around : layerBackground(style, around, !keepWhite);
  const isWhitePage = !isContents && !keepWhite && !around.isOnPaint && isWhiteBackground(style);
  return {
    element,
    style,
    textLength: countOwnText(element),
    isInLink: around.isInLink || (element.tagName === "A" && element.hasAttribute("href")),
    ...fade,
    isOnPaint: layered.isOnPaint,
    isColouredPaint: layered.isColouredPaint,
    ground: layered.ground,
    paper: layered.paper,
    isWhitePage,
    isPictureOnPage: !isContents && !around.isOnPaint && style.backgroundImage !== "none",
  };
}

/** Reads every element of a mail that is to lie on this page, in the order they are written. */
export function readMailParts(
  view: Window,
  page: Colour,
  ignoreRootPaint = false,
): ReadonlyArray<MailPart> {
  const { body, documentElement } = view.document;
  const htmlStyle = view.getComputedStyle(documentElement);
  const htmlPainted = !ignoreRootPaint && isPainted(htmlStyle);
  const outside: Place = {
    isInLink: false,
    isRemoved: false,
    opacity: 1,
    isOnPaint: htmlPainted,
    isColouredPaint: htmlPainted,
    ground: htmlPainted ? readGround(htmlStyle, page) : page,
    paper: readGround(htmlStyle, WHITE),
    backdrop: undefined,
    paperBackdrop: undefined,
  };
  const colCache = new Map<HTMLTableElement, TableColumns>();
  const parts = new Map<Element | null, MailPart>();
  for (const element of [body, ...body.querySelectorAll<HTMLElement>("*")]) {
    const around = applyColumnPlace({
      view,
      element,
      around: parts.get(element.parentElement) ?? outside,
      parts,
      colCache,
    });
    const keepWhite = isOverPaintedColumn(view, element, colCache, isPainted);
    parts.set(element, readPart(view, element, around, keepWhite));
  }
  return [...parts.values()];
}
