import { type Colour, layOver, measureContrast, readColour, WHITE } from "./mailColour.ts";
import { type Borders, listFrames, readBorders } from "./mailLines.ts";
import { disableDarkMediaQueries } from "./mailMedia.ts";
import { isDark, isPlain, makeReadable, mixColours, tintLike, writeColour } from "./mailShades.ts";

/** How text looks in the app around a mail, as the browser computed it. */
export interface HostLook {
  readonly fontFamily: string;
  readonly ink: string;
  readonly secondary: string;
  readonly muted: string;
  readonly line: string;
  readonly canvas: string;
}

interface Palette {
  readonly ground: Colour;
  readonly ink: Colour;
  readonly secondary: Colour;
  readonly muted: Colour;
  readonly line: Colour;
  readonly font: string;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** What an element looked like as sent, read before anything is changed. */
interface Sent {
  readonly fill: Colour;
  readonly hasPicture: boolean;
  /** The size its picture is repeated at, where the mail says so. */
  readonly tile: Size | undefined;
  /** What its words are drawn in: their fill, or their outline where that is see-through. */
  readonly colour: string;
  readonly hasClearFill: boolean;
  /** How faint its own words are, where they can still be read as sent. */
  readonly opacity: number;
  readonly font: string;
  readonly borders: Borders;
  readonly hasText: boolean;
}

/** What is behind an element: as sent, and as it is shown now. */
interface Surface {
  readonly sent: Colour;
  readonly shown: Colour;
  /** Whether it is a brand colour or a picture, on which everything stays as sent. */
  readonly isKept: boolean;
  /** Whether a picture was on it as sent, so that `sent` is not what was seen. */
  readonly hadPicture: boolean;
}

interface Behind {
  readonly parent: Surface;
  /** The nearest surface that is not a brand's. */
  readonly themed: Surface;
}

interface Page {
  readonly palette: Palette;
  readonly sent: ReadonlyMap<HTMLElement, Sent>;
  /** The colours of the blocks that make up most of the mail. */
  readonly papers: ReadonlySet<string>;
  readonly sizes: ReadonlyMap<HTMLElement, Size>;
  /** The patterns that the mail is written on, which give way as paper does. */
  readonly patterns: ReadonlySet<HTMLElement>;
  /** The frames that go round the whole mail, with the properties that draw them. */
  readonly frames: ReadonlyMap<HTMLElement, ReadonlyArray<string>>;
  readonly pictures: Map<Element, Colour>;
}

const READABLE = 4.5;
/** What is readable on the flat pane and stays so on the dots of its texture. */
const READABLE_ON_DOTS = 5.3;
const STRONG = 7;
const HIDDEN = 1.2;
const NEARLY_WHITE = 1.4;
const NEARLY_BLACK = 14;
const PAPER_SHARE = 0.5;
const PATTERN_REPEATS = 3;
const PAPER_WIDTH = 320;
const RULE_THICKNESS = 3;
const FAINTEST_WORDS = 0.3;
const MORE_THAN_WORDS = ":not(a,b,strong,i,em,u,span,font,small,br)";
const CLEAR: Colour = { ...WHITE, alpha: 0 };
const OWN_FONT = /mono|courier|menlo|consolas|(?<!sans-)serif/i;
const DEFAULT_FONT = /^["']?times/i;

function readSolid(computed: string): Colour {
  return readColour(computed) ?? CLEAR;
}

function readPalette(look: HostLook): Palette {
  return {
    ground: readSolid(look.canvas),
    ink: readSolid(look.ink),
    secondary: readSolid(look.secondary),
    muted: readSolid(look.muted),
    line: readSolid(look.line),
    font: look.fontFamily,
  };
}

function paint(element: HTMLElement, property: string, value: string): void {
  element.style.setProperty(property, value, "important");
}

function hasOwnText(element: HTMLElement): boolean {
  if (element.tagName === "LI") return true;
  for (let node = element.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim() !== "") return true;
  }
  return false;
}

/** Some mails write a colour as a gradient of only that colour, so that no app changes it. */
function readGradientColour(picture: string): string | undefined {
  if (!picture.startsWith("linear-gradient(") || picture.includes("url(")) return undefined;
  const colours = new Set(picture.match(/rgba?\([^)]*\)/g));
  return colours.size === 1 ? [...colours][0] : undefined;
}

/** Reads what an element is filled with, where a gradient of one colour can lie over another. */
function readFill({ backgroundColor }: CSSStyleDeclaration, gradientColour?: string): Colour {
  const under = readSolid(backgroundColor);
  if (gradientColour === undefined) return under;
  const over = readSolid(gradientColour);
  if (under.alpha === 1) return layOver(over, under);
  return over.alpha > 0 ? over : under;
}

function readTile(style: CSSStyleDeclaration): Size | undefined {
  if (style.backgroundRepeat !== "repeat") return undefined;
  const tile = /^([\d.]+)px(?: ([\d.]+)px)?$/.exec(style.backgroundSize);
  if (tile === null) return undefined;
  const [, width, height = width] = tile;
  return { width: Number(width), height: Number(height) };
}

function isFaded(element: HTMLElement, opacity: number): boolean {
  if (opacity === 1 || opacity < FAINTEST_WORDS) return false;
  return hasOwnText(element) && element.querySelector(MORE_THAN_WORDS) === null;
}

function readSent(element: HTMLElement, style: CSSStyleDeclaration): Sent {
  const picture = style.backgroundImage;
  const gradientColour = readGradientColour(picture);
  const opacity = Number(style.opacity);
  const { color, webkitTextFillColor: textFill } = style;
  const hasClearFill = textFill !== color && readSolid(textFill).alpha === 0;
  return {
    fill: readFill(style, gradientColour),
    hasPicture: picture !== "none" && gradientColour === undefined,
    tile: readTile(style),
    colour: hasClearFill ? color : textFill,
    hasClearFill,
    opacity: isFaded(element, opacity) ? opacity : 1,
    font: style.fontFamily,
    borders: readBorders(style),
    hasText: hasOwnText(element),
  };
}

function isChosenFont(font: string): boolean {
  return OWN_FONT.test(font) && !DEFAULT_FONT.test(font);
}

/** Whether a page can have this colour without it being a brand's: no hue, or hardly any light. */
function isPaperColour(fill: Colour): boolean {
  if (fill.alpha < 1) return false;
  const stoodOut = measureContrast(fill, WHITE);
  return isPlain(fill) || stoodOut < NEARLY_WHITE || stoodOut > NEARLY_BLACK;
}

/** Only a picture that is much smaller than its element is a pattern. Any other is worth seeing. */
function isPatternOn(tile: Size | undefined, { width, height }: Size): boolean {
  if (tile === undefined) return false;
  return tile.width * PATTERN_REPEATS <= width && tile.height * PATTERN_REPEATS <= height;
}

function measure(doc: Document, sent: Page["sent"]): Pick<Page, "sizes" | "patterns" | "papers"> {
  const pageHeight = doc.body.scrollHeight;
  const sizes = new Map<HTMLElement, Size>();
  const patterns = new Set<HTMLElement>();
  const papers = new Set<string>();
  for (const [element, { fill, hasPicture, tile }] of sent) {
    if (fill.alpha === 0 && !hasPicture) continue;
    const size = { width: element.offsetWidth, height: element.offsetHeight };
    sizes.set(element, size);
    const isPattern = hasPicture && isPatternOn(tile, size);
    if (isPattern) patterns.add(element);
    if (hasPicture && !isPattern) continue;
    const isPageSized = size.width >= PAPER_WIDTH && size.height >= pageHeight * PAPER_SHARE;
    if (isPageSized && isPaperColour(fill)) papers.add(writeColour(fill));
  }
  return { sizes, patterns, papers };
}

/**
 * Reads the whole mail before its colours are changed. The type is set in between, so that the mail
 * is laid out only once.
 */
function readPage(doc: Document, palette: Palette): Page {
  const view = doc.defaultView ?? window;
  const sent = new Map<HTMLElement, Sent>();
  const inside = doc.body.querySelectorAll<HTMLElement>("*:not(br,style)");
  for (const element of [doc.documentElement, doc.body, ...inside]) {
    sent.set(element, readSent(element, view.getComputedStyle(element)));
  }
  for (const [element, { font, hasText }] of sent) {
    if (hasText && font !== palette.font && !isChosenFont(font)) {
      paint(element, "font-family", palette.font);
    }
  }
  const frames = listFrames(doc.body);
  return { palette, sent, ...measure(doc, sent), frames, pictures: new Map() };
}

function isSame(one: Colour, other: Colour): boolean {
  return measureContrast(one, other) < 1.01;
}

function choosePanel(fill: Colour, base: Surface, { ink }: Palette): Colour {
  const stoodOut = measureContrast(fill, base.sent);
  if (stoodOut < 1.25) return tintLike(mixColours(ink, base.shown, 0.05), fill);
  return tintLike(mixColours(ink, base.shown, stoodOut < READABLE ? 0.09 : 0.16), fill);
}

function keep(fill: Colour, hadPicture: boolean): Surface {
  return { sent: fill, shown: fill, isKept: true, hadPicture };
}

function chooseBlock(size: Size, fill: Colour, themed: Surface, palette: Palette): Surface {
  if (isSame(fill, themed.sent)) return themed;
  const isRule = Math.min(size.width, size.height) <= RULE_THICKNESS;
  const shown = isRule ? palette.line : choosePanel(fill, themed, palette);
  return { sent: fill, shown, isKept: false, hadPicture: false };
}

function choosePlainSurface(
  size: Size,
  fill: Colour,
  { parent, themed }: Behind,
  { palette, papers }: Page,
): Surface {
  if (size.width >= PAPER_WIDTH && papers.has(writeColour(fill))) {
    return { sent: fill, shown: palette.ground, isKept: false, hadPicture: false };
  }
  if (!isPlain(fill)) return keep(fill, false);
  if (isSame(fill, parent.sent)) return parent;
  const isDarkBand = isDark(fill) && !isDark(parent.sent) && !isDark(palette.ground);
  if (isDarkBand) return keep(fill, false);
  return chooseBlock(size, fill, themed, palette);
}

function isPictureSeen(surface: Surface): boolean {
  return surface.isKept && surface.hadPicture;
}

/** Decides what is behind the text of an element, and behind what it holds. */
function chooseSurface(element: HTMLElement, sent: Sent, around: Behind, page: Page): Surface {
  const { parent } = around;
  const size = page.sizes.get(element);
  if (size === undefined) return parent;
  const fill = layOver(sent.fill, parent.sent);
  const isPattern = page.patterns.has(element);
  if (sent.hasPicture && !isPattern) return keep(fill, true);
  if (sent.fill.alpha < 1 && isPictureSeen(parent)) return keep(fill, true);
  const surface = choosePlainSurface(size, fill, around, page);
  return isPattern ? { ...surface, hadPicture: true } : surface;
}

function chooseText(sent: Sent, behind: Surface, palette: Palette): string {
  if (behind.isKept) return sent.colour;
  const full = readSolid(sent.colour);
  const colour = layOver({ ...full, alpha: full.alpha * sent.opacity }, behind.sent);
  const stoodOut = behind.hadPicture ? STRONG : measureContrast(colour, behind.sent);
  if (stoodOut < HIDDEN) return writeColour(behind.shown);
  if (!isPlain(colour)) {
    const wanted = Math.min(STRONG, Math.max(READABLE_ON_DOTS, stoodOut));
    return writeColour(makeReadable(colour, behind.shown, wanted));
  }
  const softer = stoodOut >= READABLE ? palette.secondary : palette.muted;
  const ink = stoodOut >= STRONG ? palette.ink : softer;
  return writeColour(makeReadable(ink, behind.shown, READABLE_ON_DOTS));
}

/**
 * The fill is written too, because what is inside would keep the one that an element around it has.
 * On what stays as sent it follows the colour, so that a badge drawn by the mail keeps its own.
 */
function paintText(element: HTMLElement, sent: Sent, behind: Surface, palette: Palette): void {
  const colour = chooseText(sent, behind, palette);
  paint(element, "color", colour);
  if (sent.hasClearFill) return;
  paint(element, "-webkit-text-fill-color", behind.isKept ? "currentcolor" : colour);
}

/** What stays as sent also keeps the ground it was seen on, where it is see-through. */
function paintFill(element: HTMLElement, sent: Sent, behind: Surface, parent: Surface): void {
  if (behind.isKept) {
    if (sent.fill.alpha === 1 || isPictureSeen(parent)) return;
    const property = sent.hasPicture ? "background-color" : "background";
    paint(element, property, writeColour(behind.sent));
    return;
  }
  const isSeen = parent.isKept || !isSame(behind.shown, parent.shown);
  paint(element, "background", isSeen ? writeColour(behind.shown) : "transparent");
}

/** A line in the colour of what it is on or around is part of that, as on a button. */
function paintBorders(
  element: HTMLElement,
  { borders }: Sent,
  { behind, parent }: { readonly behind: Surface; readonly parent: Surface },
  { palette, frames }: Page,
): void {
  for (const [side, sentColour] of borders) {
    const colour = layOver(sentColour, parent.sent);
    const property = `border-${side}-color`;
    if (isSame(colour, behind.sent)) {
      paint(element, property, writeColour(behind.shown));
    } else if (!parent.isKept && isPlain(colour)) {
      const line = isSame(colour, parent.sent) ? parent.shown : palette.line;
      paint(element, property, writeColour(line));
    }
  }
  if (behind.isKept || !isSame(behind.shown, parent.shown)) return;
  for (const property of frames.get(element) ?? []) {
    paint(element, property, property === "box-shadow" ? "none" : "transparent");
  }
}

function paintElement(element: HTMLElement, around: Behind, page: Page): void {
  const sent = page.sent.get(element);
  if (sent === undefined) return;
  const { parent } = around;
  const behind = chooseSurface(element, sent, around, page);
  if (page.sizes.has(element)) paintFill(element, sent, behind, parent);
  if (sent.hasText) paintText(element, sent, behind, page.palette);
  if (sent.opacity < 1 && !behind.isKept) paint(element, "opacity", "1");
  paintBorders(element, sent, { behind, parent }, page);
  if (element.tagName === "IMG" && isDark(behind.sent) !== isDark(behind.shown)) {
    page.pictures.set(element, behind.sent);
  }
  const inside = { parent: behind, themed: behind.isKept ? around.themed : behind };
  for (const child of element.children) paintElement(child as HTMLElement, inside, page);
}

/**
 * Sets a mail in the colours and type of the app. Its paper gives way to the pane, its panels and
 * lines take the app's, and its text the app's ink. Brand colours stay, and coloured text keeps its
 * hue, both readable. The mail is laid out as sent when this runs. Returns the pictures that went
 * from a light ground to a dark one or back, with the ground they were made for.
 */
export function setMailInTheme(doc: Document, look: HostLook): ReadonlyMap<Element, Colour> {
  const root = doc.documentElement;
  paint(root, "color-scheme", "light");
  disableDarkMediaQueries(doc);
  const page = readPage(doc, readPalette(look));
  const ground = { sent: WHITE, shown: page.palette.ground, isKept: false, hadPicture: false };
  paintElement(root, { parent: ground, themed: ground }, page);
  return page.pictures;
}
