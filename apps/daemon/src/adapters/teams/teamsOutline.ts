import { type DefaultTreeAdapterMap, parseFragment, serializeOuter } from "parse5";

import { ChatOutline, describeLink } from "../chatOutline.ts";
import { isTeamsEmoji, isTeamsMedia, readAttribute, TEAMS_MENTION_TYPE } from "./teamsElements.ts";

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

const LINE_TAGS = new Set(["p", "div", "br"]);
const PLACE_TAGS = new Set(["ul", "li", "blockquote"]);
const PLAIN_TAGS = new Set([...LINE_TAGS, ...PLACE_TAGS, "span", "a"]);
const LOOK_BY_TAG: ReadonlyMap<string, string> = new Map([
  ["b", "bold"],
  ["strong", "bold"],
  ["i", "italic"],
  ["em", "italic"],
  ["u", "underline"],
]);

/** Lists the styles that show. The space around a text is up to the app that shows it. */
function listStyles(element: Element): ReadonlyArray<string> {
  return readAttribute(element, "style")
    .split(";")
    .map((style) => style.replace(/\s+/g, "").toLowerCase())
    .filter((style) => style.length > 0 && !/^(?:margin|padding)|:inherit$/.test(style));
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

function addElement(context: OutlineContext, element: Element, outer: Spot): void {
  const { outline, people } = context;
  const { tagName } = element;
  if (isTeamsEmoji(element)) {
    outline.addText(readAttribute(element, "alt"), outer.look);
    return;
  }
  const isPlace = PLACE_TAGS.has(tagName);
  const isMedia = isTeamsMedia(element);
  const spot: Spot = {
    place: isPlace ? `${outer.place} ${tagName}${readAttribute(element, "itemtype")}` : outer.place,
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
  if (ownsLine) outline.startLine(outer.place, outer.part);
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
