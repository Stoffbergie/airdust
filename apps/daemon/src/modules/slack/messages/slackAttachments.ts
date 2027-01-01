import type { ChatBodyBlock } from "@airdust/contracts";

import { ChatBodyBuilder, chatBodyToText, listChatLinks } from "../../chat/messages/chatBody.ts";
import {
  hasSlackLinkCard,
  listSlackSharedBlocks,
  readSlackFiles,
  readSlackPictureUrl,
} from "../files/slackFiles.ts";
import { asRecords, asString } from "../slackHttp.ts";
import {
  appendSlackBlocks,
  appendSlackButton,
  appendSlackFacts,
  appendSlackLink,
  isKnownSlackBlock,
  parseSlackBlocks,
} from "./slackBlockKit.ts";
import { parseSlackMarkup, type SlackNames } from "./slackMarkup.ts";

type Fields = Record<string, unknown>;

const NO_FALLBACK = "[no preview available]";

/** Reads what an app says for where its attachment cannot be shown, unless Slack filled that in. */
function readFallback(attachment: Fields): string {
  const fallback = asString(attachment["fallback"]);
  return fallback === NO_FALLBACK ? "" : fallback;
}

/** Reads what a message someone passed on says. Its text is often only a summary of its blocks. */
function readSharedText(attachment: Fields, names: SlackNames): ReadonlyArray<ChatBodyBlock> {
  const blocks = listSlackSharedBlocks(attachment);
  const read = parseSlackBlocks(blocks, names);
  if (read !== undefined) return read;
  const text = asString(attachment["text"]);
  const isOnlyFile = blocks.length === 0 && readSlackFiles(attachment).length > 0;
  if (text.length > 0 || isOnlyFile) return parseSlackMarkup(text, names);
  return parseSlackMarkup(readFallback(attachment), names);
}

/** The address of a reply names the thread it is in. */
function isSharedReply(attachment: Fields): boolean {
  const threadTs = URL.parse(asString(attachment["from_url"]))?.searchParams.get("thread_ts");
  return typeof threadTs === "string" && threadTs !== asString(attachment["ts"]);
}

/** Shows a message someone passed on as a quote of who wrote it. */
function appendSharedMessage(body: ChatBodyBuilder, attachment: Fields, names: SlackNames): void {
  const author = asString(attachment["author_name"]) || asString(attachment["author_subname"]);
  const channelId = asString(attachment["channel_id"]) || undefined;
  body.startPassedOn(asString(attachment["ts"]) || undefined, {
    channelExternalId: channelId,
    channelName: channelId && names.channelName(channelId),
    personId: asString(attachment["author_id"]) || undefined,
    isReply: isSharedReply(attachment),
    isUnnamed: author.length === 0 || undefined,
  });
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
  const known = asRecords(attachment["blocks"]).filter(isKnownSlackBlock);
  appendSlackBlocks(body, parseSlackBlocks(known, names) ?? []);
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

/** Whether an attachment is a message someone passed on. */
export function isSlackShared(attachment: Fields): boolean {
  return attachment["is_share"] === true || attachment["is_msg_unfurl"] === true;
}

/** Whether all words and links of some text are in another one. */
function hasSameContent(
  read: ReadonlyArray<ChatBodyBlock>,
  added: ReadonlyArray<ChatBodyBlock>,
): boolean {
  const links = new Set(listChatLinks(read));
  return (
    chatBodyToText(read).includes(chatBodyToText(added)) &&
    listChatLinks(added).every((link) => links.has(link))
  );
}

/**
 * Reads what an app put under a message. Its fallback is added when a part of it cannot be shown,
 * unless that says nothing new.
 */
function readAppAttachment(attachment: Fields, names: SlackNames): ReadonlyArray<ChatBodyBlock> {
  const body = new ChatBodyBuilder();
  appendAppAttachment(body, attachment, names);
  const read = body.build();
  const isShown = read.length > 0 || readSlackPictureUrl(attachment) !== undefined;
  if (isShown && asRecords(attachment["blocks"]).every(isKnownSlackBlock)) return read;
  const fallback = parseSlackMarkup(readFallback(attachment), names);
  return hasSameContent(read, fallback) ? read : [...read, ...fallback];
}

/** Reads what stands under a message: what an app put there, and messages passed on. */
export function parseSlackAttachments(
  value: unknown,
  names: SlackNames,
): ReadonlyArray<ChatBodyBlock> {
  const body = new ChatBodyBuilder();
  for (const attachment of asRecords(value)) {
    const isPreview = asString(attachment["from_url"]).length > 0;
    if (isSlackShared(attachment)) appendSharedMessage(body, attachment, names);
    else if (!isPreview || !hasSlackLinkCard(attachment)) {
      appendSlackBlocks(body, readAppAttachment(attachment, names));
    }
    body.append("text", "\n\n");
  }
  return body.build();
}
