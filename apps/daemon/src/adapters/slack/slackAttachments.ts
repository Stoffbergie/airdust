import type { ChatBodyBlock } from "@airdust/contracts";

import { ChatBodyBuilder } from "../chatBody.ts";
import {
  appendSlackBlocks,
  appendSlackButton,
  appendSlackFacts,
  appendSlackLink,
  isKnownSlackBlock,
  parseSlackBlocks,
} from "./slackBlockKit.ts";
import { hasSlackLinkCard, listSlackSharedBlocks, readSlackFiles } from "./slackFiles.ts";
import { asRecords, asString } from "./slackHttp.ts";
import { parseSlackMarkup, type SlackNames } from "./slackMarkup.ts";

type Fields = Record<string, unknown>;

/** Reads what a message someone passed on says. That of an app often has only blocks. */
function readSharedText(attachment: Fields, names: SlackNames): ReadonlyArray<ChatBodyBlock> {
  const text = asString(attachment["text"]);
  if (text.length > 0) return parseSlackMarkup(text, names);
  const read = parseSlackBlocks(listSlackSharedBlocks(attachment), names);
  if (read !== undefined || readSlackFiles(attachment).length > 0) return read ?? [];
  return parseSlackMarkup(asString(attachment["fallback"]), names);
}

/** Adds the blocks of an attachment that are known here, or else what the app says instead. */
function appendOwnBlocks(body: ChatBodyBuilder, attachment: Fields, names: SlackNames): void {
  const blocks = asRecords(attachment["blocks"]);
  const known = blocks.filter(isKnownSlackBlock);
  const read = parseSlackBlocks(known, names);
  const fallback = known.length < blocks.length ? asString(attachment["fallback"]) : "";
  appendSlackBlocks(body, read ?? parseSlackMarkup(fallback, names));
}

/** Shows a message someone passed on as a quote of who wrote it. */
function appendSharedMessage(body: ChatBodyBuilder, attachment: Fields, names: SlackNames): void {
  const author = asString(attachment["author_name"]) || asString(attachment["author_subname"]);
  if (author.length > 0) body.append("quote", `${author}\n`, { bold: true });
  body.appendQuoted(readSharedText(attachment, names));
}

function appendTitle(body: ChatBodyBuilder, attachment: Fields, names: SlackNames): void {
  const title = asString(attachment["title"]);
  if (title.length === 0 || hasSlackLinkCard(attachment)) return;
  if (appendSlackLink(body, title, attachment["title_link"])) return;
  appendSlackBlocks(
    body,
    parseSlackMarkup(title, names).map((block) => ({
      ...block,
      spans: block.spans.map((span) => ({ ...span, bold: true })),
    })),
  );
}

function appendAppAttachment(body: ChatBodyBuilder, attachment: Fields, names: SlackNames): void {
  const addMarkup = (key: string) =>
    appendSlackBlocks(body, parseSlackMarkup(asString(attachment[key]), names));
  addMarkup("pretext");
  addMarkup("author_name");
  appendTitle(body, attachment, names);
  addMarkup("text");
  appendOwnBlocks(body, attachment, names);
  appendSlackFacts(
    body,
    asRecords(attachment["fields"]).map((field): ReadonlyArray<ChatBodyBlock> => [
      { kind: "text", spans: [{ text: asString(field["title"]), bold: true }] },
      ...parseSlackMarkup(asString(field["value"]), names),
    ]),
  );
  for (const action of asRecords(attachment["actions"])) appendSlackButton(body, action);
  addMarkup("footer");
}

function isShared(attachment: Fields): boolean {
  return attachment["is_share"] === true || attachment["is_msg_unfurl"] === true;
}

/** Reads what stands under a message: what an app put there, and messages passed on. */
export function parseSlackAttachments(
  value: unknown,
  names: SlackNames,
): ReadonlyArray<ChatBodyBlock> {
  const body = new ChatBodyBuilder();
  for (const attachment of asRecords(value)) {
    if (isShared(attachment)) appendSharedMessage(body, attachment, names);
    else if (asString(attachment["from_url"]).length === 0) {
      appendAppAttachment(body, attachment, names);
    }
    body.append("text", "\n\n");
  }
  return body.build();
}
