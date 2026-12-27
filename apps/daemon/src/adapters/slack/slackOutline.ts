import { ChatOutline, describeLink, HARD_SPACE } from "../chatOutline.ts";
import { slackShortcodeToEmoji } from "./slackEmoji.ts";
import { asRecord, asString } from "./slackHttp.ts";

type Fields = Record<string, unknown>;

/** Where the lines of a part stand. */
interface Spot {
  readonly place: string;
  readonly part: number;
}

function readRecords(value: unknown): ReadonlyArray<Fields> {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

/** The settings of a part that change how it looks. The rest is its content. */
function describeSettings({ type, elements: _elements, block_id: _id, ...settings }: Fields) {
  const set = Object.entries(settings).filter(([, value]) => Boolean(value));
  return JSON.stringify([type, ...set.toSorted(([a], [b]) => a.localeCompare(b))]);
}

function listStyles(element: Fields): ReadonlyArray<string> {
  return Object.entries(asRecord(element["style"]))
    .filter(([, isOn]) => Boolean(isOn))
    .map(([style]) => style);
}

/** An own emoji of a workspace as `:name:`, or nothing for one that every app has. */
function readOwnEmoji({ type, name }: Fields): string | undefined {
  const text = `:${asString(name)}:`;
  return type === "emoji" && slackShortcodeToEmoji(asString(name)) === text ? text : undefined;
}

function readEmoji({ name, skin_tone: tone }: Fields): string {
  return slackShortcodeToEmoji(
    `${asString(name)}${Number(tone) > 0 ? `::skin-tone-${String(tone)}` : ""}`,
  );
}

function addElement(outline: ChatOutline, element: Fields, spot: Spot): void {
  const text = typeof element["text"] === "string" ? element["text"] : "";
  const styles = listStyles(element);
  switch (element["type"]) {
    case "text":
      text.split("\n").forEach((line, index) => {
        if (index > 0) outline.startLine(spot.place, spot.part);
        outline.keepLine();
        outline.addText(line.replaceAll(" ", HARD_SPACE), styles);
      });
      return;
    case "link": {
      const url = asString(element["url"]);
      outline.addText(text || url, [...styles, ...describeLink(url, text || url)]);
      return;
    }
    case "emoji": {
      const own = readOwnEmoji(element);
      if (own === undefined) outline.addText(readEmoji(element), styles);
      else outline.addText(own, ["emoji"]);
      return;
    }
    case "user":
      outline.addText(asString(element["user_id"]), [...styles, "mention"]);
      return;
    default:
      outline.addText(JSON.stringify(element), ["other"]);
  }
}

function addPart(outline: ChatOutline, part: Fields): void {
  const isList = part["type"] === "rich_text_list";
  const isSection = part["type"] === "rich_text_section";
  const place = isSection ? "" : describeSettings(part);
  for (const section of isList ? readRecords(part["elements"]) : [part]) {
    const spot = { place, part: isSection ? 0 : outline.startPart() };
    outline.startLine(spot.place, spot.part);
    for (const element of readRecords(section["elements"])) addElement(outline, element, spot);
    if (isList) outline.endEntry(spot.place, spot.part);
  }
}

/** Lists what the blocks of a Slack message say, to compare them with those of another one. */
export function outlineSlackBlocks(blocks: unknown): string {
  const outline = new ChatOutline();
  for (const block of readRecords(blocks)) {
    if (block["type"] === "rich_text") {
      for (const part of readRecords(block["elements"])) addPart(outline, part);
    } else {
      outline.startLine("other", outline.startPart());
      outline.addText(JSON.stringify(block));
    }
  }
  return outline.toString();
}

/** Lists the own emoji of a workspace in the blocks of a message, each as `:name:`. */
export function listOwnSlackEmoji(blocks: unknown): ReadonlyArray<string> {
  return readRecords(blocks).flatMap((block) => {
    const own = readOwnEmoji(block);
    return [...(own === undefined ? [] : [own]), ...listOwnSlackEmoji(block["elements"])];
  });
}
