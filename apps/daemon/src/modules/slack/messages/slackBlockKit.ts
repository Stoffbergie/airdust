import type { ChatBodyBlock } from "@airdust/contracts";

import { ChatBodyBuilder, type ChatBodyOptions } from "../../chat/messages/chatBody.ts";
import { replaceShortcodes } from "../../emoji/emojiShortcodes.ts";
import { readSlackPictureUrl } from "../files/slackFiles.ts";
import { asRecord, asRecords, asString } from "../slackHttp.ts";
import { decodeEntities, parseSlackMarkup, type SlackNames } from "./slackMarkup.ts";
import { appendSlackRichText, isKnownSlackRichText } from "./slackRichText.ts";

type Fields = Record<string, unknown>;
type BlockReader = (body: ChatBodyBuilder, block: Fields, names: SlackNames) => void;
type Blocks = ReadonlyArray<ChatBodyBlock>;

const FIELDS_PER_ROW = 2;

function readPlainText(value: unknown): string {
  return replaceShortcodes(decodeEntities(asString(value)));
}

/** Reads a text an app wrote, which has markup in it unless the app said otherwise. */
function readTextObject(value: unknown, names: SlackNames): Blocks {
  const { type, text } = asRecord(value);
  if (type !== "plain_text") return parseSlackMarkup(asString(text), names);
  const plain = readPlainText(text);
  return plain.length === 0 ? [] : [{ kind: "text", spans: [{ text: plain }] }];
}

/** Adds blocks that were read elsewhere. */
export function appendSlackBlocks(body: ChatBodyBuilder, blocks: Blocks): void {
  for (const block of blocks) body.appendBlock(block);
}

/** Adds a link on a line of its own, and returns whether it leads anywhere. */
export function appendSlackLink(body: ChatBodyBuilder, label: string, url: unknown): boolean {
  const href = asString(url);
  if (!/^(?:https?|mailto):/i.test(href)) return false;
  if (!body.isAtLineStart("text")) body.append("text", "\n");
  body.append("text", readPlainText(label) || href, { href });
  return true;
}

/** Adds short facts two to a row, the way Slack shows them. */
export function appendSlackFacts(body: ChatBodyBuilder, facts: ReadonlyArray<Blocks>): void {
  if (facts.length < FIELDS_PER_ROW) {
    for (const fact of facts) appendSlackBlocks(body, fact);
    return;
  }
  const rows = Array.from({ length: Math.ceil(facts.length / FIELDS_PER_ROW) }, (_, row) =>
    facts.slice(row * FIELDS_PER_ROW, (row + 1) * FIELDS_PER_ROW),
  );
  body.appendTable(rows);
}

/** Adds what a button leads to. One that only tells the app something cannot be pressed here. */
export function appendSlackButton(body: ChatBodyBuilder, button: Fields): void {
  const { text } = button;
  appendSlackLink(
    body,
    asString(typeof text === "string" ? text : asRecord(text)["text"]),
    button["url"],
  );
}

function readTableRows(block: Fields): ReadonlyArray<ReadonlyArray<Fields>> {
  return Array.isArray(block["rows"]) ? block["rows"].map(asRecords) : [];
}

/** Reads a cell without formatting. One with a number may come without the text to show for it. */
function readRawCell(cell: Fields): string {
  const text = readPlainText(cell["text"]);
  const { value } = cell;
  return text.length === 0 && typeof value === "number" ? String(value) : text;
}

function readCell(cell: Fields, names: SlackNames): Blocks {
  const body = new ChatBodyBuilder();
  if (cell["type"] === "rich_text") appendSlackRichText(body, cell, names);
  else body.append("text", readRawCell(cell));
  return body.build();
}

const BLOCK_READERS: Readonly<Record<string, BlockReader>> = {
  rich_text: appendSlackRichText,
  header: (body, block) => {
    const text = readPlainText(asRecord(block["text"])["text"]);
    body.append("text", text, { bold: true, heading: 2 });
  },
  section: (body, block, names) => {
    appendSlackBlocks(body, readTextObject(block["text"], names));
    const fields = asRecords(block["fields"]).map((field) => readTextObject(field, names));
    appendSlackFacts(body, fields);
    appendSlackButton(body, asRecord(block["accessory"]));
  },
  context: (body, block, names) => {
    const texts = asRecords(block["elements"]).filter(({ type }) => type !== "image");
    texts.forEach((text, index) => {
      if (index > 0) body.append("text", " · ");
      for (const { spans } of readTextObject(text, names)) {
        for (const { text: words, ...style } of spans) body.append("text", words, style);
      }
    });
  },
  divider: () => undefined,
  actions: (body, block) => {
    for (const button of asRecords(block["elements"])) appendSlackButton(body, button);
  },
  image: (body, block) => {
    const title = asString(asRecord(block["title"])["text"]);
    const isShown = readSlackPictureUrl(block) !== undefined;
    const words = isShown ? title : title || asString(block["alt_text"]);
    if (isShown || !appendSlackLink(body, words, block["image_url"])) {
      body.append("text", readPlainText(words));
    }
  },
  table: (body, block, names) => {
    const rows = readTableRows(block);
    body.appendTable(
      rows.map((cells) => cells.map((cell) => readCell(cell, names))),
      true,
    );
  },
};

/** Whether everything in a block is read here. */
export function isKnownSlackBlock(block: Fields): boolean {
  const type = asString(block["type"]);
  if (type === "rich_text") return isKnownSlackRichText(block);
  const cells = readTableRows(block).flat();
  const areCellsKnown = cells.every(
    (cell) => cell["type"] !== "rich_text" || isKnownSlackBlock(cell),
  );
  return Object.hasOwn(BLOCK_READERS, type) && areCellsKnown;
}

/**
 * Reads the blocks Slack keeps beside a message's text: what people format, and what apps lay out.
 * In that text a typed `*` looks the same as the start of bold, and an app often puts only a
 * summary there. Returns nothing for a message without such blocks, or with one not known here.
 */
export function parseSlackBlocks(
  value: unknown,
  names: SlackNames,
  options?: ChatBodyOptions,
): Blocks | undefined {
  const blocks = asRecords(value);
  if (!blocks.every(isKnownSlackBlock)) return undefined;
  const body = new ChatBodyBuilder(options);
  blocks.forEach((block, index) => {
    const type = asString(block["type"]);
    const isApart = type !== "rich_text" || blocks[index - 1]?.["type"] !== "rich_text";
    if (index > 0 && isApart) body.append("text", "\n\n");
    BLOCK_READERS[type]?.(body, block, names);
  });
  const read = body.build();
  return read.length > 0 ? read : undefined;
}
