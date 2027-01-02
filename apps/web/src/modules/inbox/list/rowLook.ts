import { GLIDE_EASING } from "./slide.ts";

const PARTS = ["picture", "name", "time", "text", "cue"] as const;
type Part = (typeof PARTS)[number];

const IDENTITY = ["id", "data-row", "data-inbox-id", "data-selected", "aria-selected"];

/** A part of a row, from the corner of the row: a picture by its middle, a text by its start. */
interface Box {
  readonly left: number;
  readonly middle: number;
  readonly size: number;
}

/** How a part looks when the row turns round on its way. */
interface PartNow {
  readonly box: Box;
  /** Where it is in the look it had before that. */
  readonly leftBox: Box | undefined;
  /** How much there is to see of it in the look it had, and in the one it was getting. */
  readonly seen: readonly [number, number];
}

export type PartsNow = ReadonlyMap<Part, PartNow>;

/** Copies a row as a picture of itself, which nothing takes for the row. */
export function makeLook(row: HTMLElement): HTMLElement {
  const look = row.cloneNode(true) as HTMLElement;
  for (const element of [look, ...look.querySelectorAll<HTMLElement>("*")]) {
    for (const name of IDENTITY) element.removeAttribute(name);
  }
  look.classList.add("airdust-travelling");
  look.classList.remove("relative");
  return look;
}

function findPart(look: HTMLElement | undefined, part: Part): HTMLElement | null {
  return look?.querySelector<HTMLElement>(`[data-part="${part}"]`) ?? null;
}

/** Has a look that was on its way stand still as it will be in the end. */
export function stopParts(look: HTMLElement): void {
  for (const part of PARTS) {
    for (const animation of findPart(look, part)?.getAnimations() ?? []) animation.cancel();
  }
}

/** Takes over what changed in the row that it becomes, such as a name that turns bold. */
export function updateLook(look: HTMLElement, row: HTMLElement): void {
  for (const part of PARTS) {
    const shown = findPart(look, part);
    const current = findPart(row, part);
    if (shown === null || current === null) continue;
    shown.className = current.className;
    const children = [...current.cloneNode(true).childNodes];
    const isSame =
      children.length === shown.childNodes.length &&
      children.every((child, place) => child.isEqualNode(shown.childNodes[place]!));
    if (!isSame) shown.replaceChildren(...children);
  }
}

function measure(element: HTMLElement, corner: DOMRect): Box {
  const isPicture = element.dataset["part"] === "picture";
  const words = document.createRange();
  words.selectNodeContents(element);
  const measured = (isPicture && element.firstElementChild) || words;
  const box = measured.getBoundingClientRect();
  return {
    left: box.left - corner.left + (isPicture ? box.width / 2 : 0),
    middle: box.top + box.height / 2 - corner.top,
    size: Math.max(box.height, 1),
  };
}

function readOpacity(element: HTMLElement | null): number {
  return element === null ? 0 : Number(getComputedStyle(element).opacity);
}

export function readPartsNow(root: HTMLElement, left: HTMLElement, look: HTMLElement): PartsNow {
  const corner = root.getBoundingClientRect();
  const parts = new Map<Part, PartNow>();
  for (const part of PARTS) {
    const element = findPart(look, part);
    if (element === null) continue;
    const before = left === look ? null : findPart(left, part);
    parts.set(part, {
      box: measure(element, corner),
      leftBox: before === null ? undefined : measure(before, corner),
      seen: [readOpacity(element), readOpacity(before)],
    });
  }
  return parts;
}

/** Has a part that stands in one box look as if it stands in another. */
function placeAt(element: HTMLElement, own: Box, to: Box): string {
  const zoom = element.currentCSSZoom;
  const x = (to.left - own.left) / zoom;
  const y = (to.middle - own.middle) / zoom;
  return `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${(to.size / own.size).toFixed(4)})`;
}

/** Fades between two moments, as parts of the time, and stays as it is before and after. */
function fade(
  element: HTMLElement,
  [from, to]: readonly [number, number],
  { start, end, duration }: { start: number; end: number; duration: number },
): void {
  const frames = [
    { opacity: from, offset: 0 },
    { opacity: from, offset: start },
    { opacity: to, offset: end },
    { opacity: to, offset: 1 },
  ];
  element.animate(frames, { duration, fill: "forwards" });
}

/** One part in both looks: the old one, which is the row that left, and the one it lands with. */
interface Pair {
  readonly left: HTMLElement;
  readonly look: HTMLElement;
  readonly leftBox: Box;
  readonly lookBox: Box;
  readonly now: PartNow;
}

function move(element: HTMLElement, own: Box, way: readonly [Box, Box], duration: number): void {
  const frames = way.map((box) => ({ transform: placeAt(element, own, box) }));
  const timing = { duration, easing: GLIDE_EASING };
  element.animate(frames, { ...timing, fill: "both" });
}

/** The text stands under the name in one look and beside it in the other, so it changes over. */
function changeText({ left, look, leftBox, lookBox, now }: Pair, duration: number): void {
  const away = { ...now.box, left: now.box.left + 6, middle: now.box.middle - 7 };
  const beside = { ...lookBox, left: lookBox.left + 12, middle: lookBox.middle + 2 };
  const near = (now.seen[1] > 0 && now.leftBox) || beside;
  move(left, leftBox, [now.box, away], duration);
  move(look, lookBox, [near, lookBox], duration);
  fade(left, [now.seen[0], 0], { start: 0, end: 0.25, duration });
  fade(look, [now.seen[1], 1], { start: 0, end: 0.45, duration });
}

/** Whether a part that is there to see in full is as high in the row it becomes. */
function isOnSameLine({ now, lookBox }: Pair): boolean {
  return now.seen[0] === 1 && Math.abs(now.box.middle - lookBox.middle) < 1;
}

function findPair(
  part: Part,
  { root, left, look, now }: Omit<LookChange, "duration" | "hasButtons">,
): Pair | undefined {
  const pair = { left: findPart(left, part), look: findPart(look, part) };
  if (pair.left === null || pair.look === null) return undefined;
  const corner = root.getBoundingClientRect();
  const leftBox = measure(pair.left, corner);
  const lookBox = measure(pair.look, corner);
  return {
    left: pair.left,
    look: pair.look,
    leftBox,
    lookBox,
    now: now?.get(part) ?? { box: leftBox, leftBox: undefined, seen: [1, 0] },
  };
}

/** Has the buttons fade that the row showed, in the room that they took from its text. */
function fadeButtons(left: HTMLElement, buttons: HTMLElement, duration: number): void {
  buttons.style.visibility = "visible";
  const row = left.querySelector<HTMLElement>(".airdust-row");
  if (row !== null) row.style.paddingRight = `${String(buttons.offsetWidth)}px`;
  fade(buttons, [1, 0], { start: 0, end: 0.18, duration });
}

/** Shows the time again where buttons were in its place. */
function showTime(time: HTMLElement | null, seen: number, duration: number): void {
  if (time !== null && seen < 1) fade(time, [seen, 1], { start: 0.16, end: 0.4, duration });
}

function changePart(part: Part, pair: Pair, duration: number): void {
  const origin = part === "picture" ? "center" : "left center";
  pair.left.style.transformOrigin = origin;
  pair.look.style.transformOrigin = origin;
  if (part === "text" && !isOnSameLine(pair)) {
    changeText(pair, duration);
    return;
  }
  pair.left.style.visibility = "hidden";
  move(pair.look, pair.lookBox, [pair.now.box, pair.lookBox], duration);
}

interface LookChange {
  readonly root: HTMLElement;
  readonly left: HTMLElement;
  readonly look: HTMLElement | undefined;
  /** Where its parts are, if it was on its way already. */
  readonly now: PartsNow | undefined;
  /** Whether its buttons were showing, in the place of its time. */
  readonly hasButtons: boolean;
  readonly duration: number;
}

/**
 * Turns the look that a row left with into the one it lands with. Only one picture, name and time
 * are ever there to see, which go from the one place to the other.
 */
export function changeLook(change: LookChange): void {
  const { left, look, hasButtons, duration } = change;
  const buttons = left.querySelector<HTMLElement>(".airdust-line-actions");
  const showsButtons = hasButtons && change.now === undefined && buttons !== null;
  if (showsButtons) fadeButtons(left, buttons, duration);
  if (look === undefined) {
    if (showsButtons) showTime(findPart(left, "time"), 0, duration);
    return;
  }
  const pairs = PARTS.map((part) => [part, findPair(part, change)] as const);
  for (const [part, pair] of pairs) {
    if (pair === undefined) continue;
    changePart(part, pair, duration);
    if (part === "time") showTime(pair.look, showsButtons ? 0 : pair.now.seen[0], duration);
  }
}

const PLATE_RADIUS = 8;
/** As high as the lowest row. */
const PLATE_HEIGHT = 30;

function makePlate(top: number, radius: number): HTMLElement {
  const plate = document.createElement("div");
  plate.className = "absolute inset-x-0 bg-surface-selected";
  plate.style.top = `${String(top)}px`;
  plate.style.height = `${String(PLATE_HEIGHT - 2 * top)}px`;
  plate.style.borderRadius = `${String(radius)}px`;
  return plate;
}

/**
 * The ground of the row, which goes from one height to another without being stretched: an upper
 * and a lower end, and a piece that fills the corners between them.
 */
export function makeGround(from: number, to: number, duration: number): HTMLElement {
  const ground = document.createElement("div");
  const upper = makePlate(0, PLATE_RADIUS);
  const lower = makePlate(0, PLATE_RADIUS);
  const middle = makePlate(PLATE_RADIUS, 0);
  const shift = (plate: HTMLElement, part: number) => {
    const frames = [from, to].map((height) => ({
      transform: `translateY(${String((height - PLATE_HEIGHT) * part)}px)`,
    }));
    const timing = { duration, easing: GLIDE_EASING };
    plate.animate(frames, { ...timing, fill: "forwards" });
  };
  shift(lower, 1);
  shift(middle, 0.5);
  ground.append(upper, middle, lower);
  fade(ground, [1, 0], { start: 0.78, end: 1, duration });
  return ground;
}

export function readGroundHeight(root: HTMLElement, ground: HTMLElement): number {
  const bottom = ground.lastElementChild?.getBoundingClientRect().bottom ?? 0;
  return (bottom - root.getBoundingClientRect().top) / root.currentCSSZoom;
}

/** Removes a copy of a row from the layer over the list, which takes no room once it is empty. */
export function removeFromLayer(root: HTMLElement): void {
  const layer = root.parentElement;
  root.remove();
  if (layer?.childElementCount === 0) layer.style.height = "";
}
