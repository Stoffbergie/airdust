import type { ChatBodyBlock } from "@airdust/contracts";

import { ChatBodyBuilder, type ChatBodyOptions } from "../chatBody.ts";
import { replaceSlackShortcodes } from "./slackEmoji.ts";
import { asRecords, asString } from "./slackHttp.ts";
import { decodeEntities, type SlackNames } from "./slackMarkup.ts";
import { appendSlackRichText, isKnownSlackRichText } from "./slackRichText.ts";

type Fields = Record<string, unknown>;
type BlockReader = (body: ChatBodyBuilder, block: Fields, names: SlackNames) => void;
type Blocks = ReadonlyArray<ChatBodyBlock>;

function readPlainText(value: unknown): string {
  return replaceSlackShortcodes(decodeEntities(asString(value)));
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
  table: (body, block, names) => {
    const rows = readTableRows(block);
    body.appendTable(
      rows.map((cells) => cells.map((cell) => readCell(cell, names))),
      true,
    );
  },
};

function isKnownBlock(block: Fields): boolean {
  const type = asString(block["type"]);
  if (type === "rich_text") return isKnownSlackRichText(block);
  const cells = readTableRows(block).flat();
  const areCellsKnown = cells.every((cell) => cell["type"] !== "rich_text" || isKnownBlock(cell));
  return Object.hasOwn(BLOCK_READERS, type) && areCellsKnown;
}

/**
 * Reads the formatted text and the tables Slack keeps beside a message's text. In that text a typed
 * `*` looks the same as the start of bold, and a table is missing. Returns nothing for a message
 * without such blocks, or with one not known here.
 */
export function parseSlackBlocks(
  value: unknown,
  names: SlackNames,
  options?: ChatBodyOptions,
): Blocks | undefined {
  const blocks = asRecords(value);
  if (!blocks.every(isKnownBlock)) return undefined;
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
