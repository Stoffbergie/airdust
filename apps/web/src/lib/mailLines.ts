import { type Colour, measureContrast, readColour, WHITE } from "./mailColour.ts";
import { isPlain } from "./mailShades.ts";

/** The sides of an element that have a line, and its colour. */
export type Borders = ReadonlyArray<readonly [side: string, colour: Colour]>;
type Words = ReadonlyArray<{ readonly parent: HTMLElement; readonly count: number }>;

const SIDES = ["top", "right", "bottom", "left"];
const SIDES_OF_A_FRAME = 3;
const FRAME_WIDTH = 320;
const NEARLY_ALL = 0.98;
const ALL_BUT_A_TITLE = 0.9;
const MOST = 0.6;
const SEEN = { opacityProperty: true, visibilityProperty: true };

export function readBorders(style: CSSStyleDeclaration): Borders {
  if (style.borderStyle === "none") return [];
  return SIDES.flatMap((side) => {
    if (style.getPropertyValue(`border-${side}-width`) === "0px") return [];
    const colour = readColour(style.getPropertyValue(`border-${side}-color`));
    return colour === undefined || colour.alpha === 0 ? [] : [[side, colour] as const];
  });
}

function isVisibleGrey(computed: string): boolean {
  const colour = readColour(computed);
  return colour !== undefined && colour.alpha > 0 && isPlain(colour);
}

/** Tells a grey shadow that is seen all round from one that is a line on one side. */
function isShadowRound(shadow: string): boolean {
  const [x = 0, y = 0, blur = 0, spread = 0] = (shadow.match(/-?[\d.]+(?=px)/g) ?? []).map(Number);
  const isRound = blur + spread > 0 && blur + spread >= Math.max(Math.abs(x), Math.abs(y));
  return isRound && isVisibleGrey(shadow.slice(0, shadow.indexOf(")") + 1));
}

/** Lists the properties that draw a grey frame: sides that look the same, a shadow, an outline. */
function listFrameProperties(element: HTMLElement): ReadonlyArray<string> {
  if (element.tagName === "PRE" || element.offsetWidth < FRAME_WIDTH) return [];
  const style = getComputedStyle(element);
  const grey = readBorders(style).filter(([, colour]) => isPlain(colour));
  const looks = Map.groupBy(grey, ([side]) => style.getPropertyValue(`border-${side}`));
  const frame = [...looks.values()].find((alike) => alike.length >= SIDES_OF_A_FRAME) ?? [];
  const properties = frame.map(([side]) => `border-${side}-color`);
  if (style.boxShadow.split(/, (?![^(]*\))/).every(isShadowRound)) properties.push("box-shadow");
  const isOutlined = style.outlineStyle !== "none" && isVisibleGrey(style.outlineColor);
  return isOutlined ? [...properties, "outline-color"] : properties;
}

/** Whether an element is a table of figures, or a cell of a table that has lines between them. */
function isInGrid(element: HTMLElement): boolean {
  const rows = [...(element.closest("table")?.rows ?? [])].map(({ cells }) => [...cells]);
  const isFilled = (cell: HTMLElement) => /\S/.test(cell.textContent) || cell.querySelector("img");
  if (element.tagName === "TABLE") return rows.some((cells) => cells.filter(isFilled).length > 1);
  if (!/^T[DH]$/.test(element.tagName)) return false;
  const others = rows.flat().filter((cell) => cell !== element);
  return others.some((cell) => readBorders(getComputedStyle(cell)).length > 0);
}

function listWords(body: HTMLElement): Words {
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const words: Array<Words[number]> = [];
  while (walker.nextNode() !== null) {
    const { nodeValue, parentElement: parent } = walker.currentNode;
    const count = nodeValue?.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
    if (count > 0 && parent?.checkVisibility(SEEN)) words.push({ parent, count });
  }
  return words;
}

function countWords(words: Words): number {
  return words.reduce((total, { count }) => total + count, 0);
}

function holds(element: HTMLElement, words: Words, share: number): boolean {
  const inside = words.filter(({ parent }) => element.contains(parent));
  return countWords(inside) >= countWords(words) * share;
}

/** Finds the words in the look that most of the mail has, and all that are as large and dark. */
function listMainWords(words: Words): { readonly alike: Words; readonly strong: Words } {
  const styled = words.map((some) => {
    const { fontSize, color } = getComputedStyle(some.parent);
    const contrast = measureContrast(readColour(color) ?? WHITE, WHITE);
    return { ...some, size: Number.parseFloat(fontSize), contrast, look: `${fontSize} ${color}` };
  });
  const looks = [...Map.groupBy(styled, ({ look }) => look).values()];
  const alike = looks.sort((one, other) => countWords(other) - countWords(one))[0] ?? [];
  const { size, contrast } = alike[0] ?? { size: 0, contrast: 0 };
  return { alike, strong: styled.filter((some) => some.size >= size && some.contrast >= contrast) };
}

/** Whether a picture is seen and can be more than a logo, by the width that the mail gives it. */
function isLargePicture(picture: HTMLImageElement): boolean {
  const width = /^([\d.]+)px$/.exec(String(picture.computedStyleMap().get("width")))?.[1];
  return picture.checkVisibility(SEEN) && !(Number(width) < FRAME_WIDTH);
}

/**
 * Finds the frames round the whole mail, with the properties that draw them. They are told by what
 * they hold, as heights change when pictures load. What holds most words has the middle one in it.
 */
export function listFrames(body: HTMLElement): ReadonlyMap<HTMLElement, ReadonlyArray<string>> {
  const frames = new Map<HTMLElement, ReadonlyArray<string>>();
  const pictures = [...body.ownerDocument.images].filter(isLargePicture);
  const words = listWords(body);
  let main: ReturnType<typeof listMainWords> | undefined;
  let left = countWords(words) / 2;
  const middle = words.find(({ count }) => (left -= count) <= 0);
  for (let element = middle?.parent; element; element = element.parentElement ?? undefined) {
    const properties = listFrameProperties(element);
    if (properties.length === 0 || !holds(element, words, MOST) || isInGrid(element)) continue;
    main ??= listMainWords(words);
    const hasText =
      holds(element, main.alike, NEARLY_ALL) && holds(element, main.strong, ALL_BUT_A_TITLE);
    const hasPictures = pictures.every((picture) => element.contains(picture));
    if (hasText && hasPictures) frames.set(element, properties);
  }
  return frames;
}
