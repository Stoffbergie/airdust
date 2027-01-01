import { type DefaultTreeAdapterMap, parseFragment, serializeOuter } from "parse5";

import { ChatOutline, describeLink } from "../../chat/messages/chatOutline.ts";
import {
  COMPANY_EMOJI_TYPE,
  isTeamsEmoji,
  isTeamsMedia,
  readAttribute,
  TEAMS_MENTION_TYPE,
} from "./teamsElements.ts";

type ChildNode = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];

/** Where a part of a message stands, and how it looks there. */
interface Spot {
  readonly place: string;
  readonly part: number;
  readonly look: ReadonlyArray<string>;
}

interface OutlineContext {
  readonly outline: ChatOutline;
  /** Who each mention names, by the number it has in the message. */
  readonly people: ReadonlyMap<string, string>;
}

const LINE_TAGS = new Set(["p", "div"]);
const PLACE_TAGS = new Set(["ul", "ol", "li", "blockquote"]);
const PLAIN_TAGS = new Set([...LINE_TAGS, ...PLACE_TAGS, "br", "span", "a"]);
const LOOK_BY_TAG: ReadonlyMap<string, string> = new Map([
  ["b", "bold"],
  ["strong", "bold"],
  ["i", "italic"],
  ["em", "italic"],
  ["u", "underline"],
]);

/** What is there without saying so, such as no space around a text. */
const DEFAULT_STYLE =
  /^(?:(?:margin|padding)[a-z-]*:\s*0(?:\.0+)?[a-z%]*(?:\s+0(?:\.0+)?[a-z%]*)*|.*:\s*inherit)$/;
const DEFAULT_SIDES = new Set(["", "auto", "left", "ltr"]);

/** Lists how an element makes its text look or where it puts it, apart from its tag. */
function listStyles(element: Element): ReadonlyArray<string> {
  const styles = readAttribute(element, "style")
    .toLowerCase()
    .split(";")
    .map((style) => style.trim())
    .filter((style) => style.length > 0 && !DEFAULT_STYLE.test(style));
  const sides = ["align", "dir"]
    .map((name) => readAttribute(element, name).toLowerCase())
    .filter((side) => !DEFAULT_SIDES.has(side));
  return [...styles, ...sides];
}

function readText(node: ChildNode): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(readText).join("") : "";
}

function listLooks(element: Element, people: OutlineContext["people"]): ReadonlyArray<string> {
  const looks = [...listStyles(element)];
  const tagLook = LOOK_BY_TAG.get(element.tagName);
  if (tagLook !== undefined) looks.push(tagLook);
  if (element.tagName === "a") {
    looks.push(...describeLink(readAttribute(element, "href").trim(), readText(element)));
  }
  if (readAttribute(element, "itemtype") === TEAMS_MENTION_TYPE) {
    const personId = people.get(readAttribute(element, "itemid")) ?? "";
    looks.push(`mention ${personId.toLowerCase()}`);
  }
  return looks;
}

/** Adds an element without anything inside of it, and returns whether it was one. */
function addLeaf(outline: ChatOutline, element: Element, { place, part, look }: Spot): boolean {
  if (isTeamsEmoji(element)) {
    const isCompanyMade = readAttribute(element, "itemtype") === COMPANY_EMOJI_TYPE;
    outline.addText(readAttribute(element, isCompanyMade ? "itemid" : "alt"), look);
    return true;
  }
  if (element.tagName !== "br") return false;
  outline.keepLine();
  outline.startLine(place, part);
  return true;
}

function leaveLine(outline: ChatOutline, tagName: string, spot: Spot, outer: Spot): void {
  if (tagName === "li") outline.endEntry(spot.place, spot.part);
  outline.startLine(outer.place, outer.part);
}

/** Says how a list or an entry of it counts, unless that is 1, 2 and so on, or a plain bullet. */
function describeCounting(element: Element): string {
  const value = readAttribute(element, "value");
  const { tagName, parentNode } = element;
  if (tagName !== "ol" && tagName !== "li") return value;
  const isNumbered = tagName === "ol" || parentNode?.nodeName === "ol";
  const type = readAttribute(element, "type");
  const ownType = type.toLowerCase() === (isNumbered ? "1" : "disc") ? "" : type;
  const start = readAttribute(element, "start").replace(/^1$/, "");
  const isReversed = element.attrs.some(({ name }) => name === "reversed");
  return `${value}${start}${ownType}${isReversed ? "reversed" : ""}`;
}

/** Says where a list or quote puts its lines. */
function describePlace(element: Element): string {
  return `${element.tagName}${describeCounting(element)}${readAttribute(element, "itemtype")}`;
}

function addElement(context: OutlineContext, element: Element, outer: Spot): void {
  const { outline, people } = context;
  const { tagName } = element;
  if (addLeaf(outline, element, outer)) return;
  const isPlace = PLACE_TAGS.has(tagName);
  const isMedia = isTeamsMedia(element);
  const spot: Spot = {
    place: isPlace ? `${outer.place} ${describePlace(element)}` : outer.place,
    part: isPlace ? outline.startPart() : outer.part,
    look: [...outer.look, ...(isMedia ? [] : listLooks(element, people))],
  };
  const ownsLine = isPlace || isMedia || LINE_TAGS.has(tagName);
  if (ownsLine) outline.startLine(spot.place, spot.part);
  if (isMedia) outline.addText(serializeOuter(element), spot.look);
  else {
    const isKnown = PLAIN_TAGS.has(tagName) || LOOK_BY_TAG.has(tagName);
    if (!isKnown) outline.addText(`<${tagName}>`, spot.look);
    addNodes(context, element.childNodes, spot);
  }
  if (ownsLine) leaveLine(outline, tagName, spot, outer);
}

function addNodes(context: OutlineContext, nodes: ReadonlyArray<ChildNode>, spot: Spot): void {
  for (const node of nodes) {
    if ("tagName" in node) addElement(context, node, spot);
    else if ("value" in node) context.outline.addText(node.value, spot.look);
  }
}

/** Lists what the HTML of a Teams message says, to compare it with that of another one. */
export function outlineTeamsHtml(html: string, people: ReadonlyMap<string, string>): string {
  const outline = new ChatOutline();
  addNodes({ outline, people }, parseFragment(html).childNodes, { place: "", part: 0, look: [] });
  return outline.toString();
}
