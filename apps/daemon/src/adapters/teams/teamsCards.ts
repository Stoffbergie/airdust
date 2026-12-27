import type { ChatBodyBlock } from "@airdust/contracts";

import { parseJsonSafe, sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { ChatBodyBuilder } from "../chatBody.ts";
import type { ParsedChatFile } from "../chatMessage.ts";
import { asRecord, asString } from "../jsonValue.ts";
import {
  appendAdaptiveCard,
  appendCardFactSet,
  appendCardLinkLine,
  asCardRecords,
  collectAdaptiveCardImages,
} from "./teamsAdaptiveCard.ts";
import { appendCardLine } from "./teamsCardMarkdown.ts";
import { parseTeamsHtml } from "./teamsHtml.ts";
import { isKeptByTeams, isPublicPicture } from "./teamsMedia.ts";

const SWIFT_B64_RE = /<swift\b[^>]*\bb64=["']([^"']+)["'][^>]*\/?>/gi;
const SWIFT_TAG_RE = /<swift\b[^>]*>[\s\S]*?<\/swift>|<swift\b[^>]*\/?>/gi;
const URI_OBJECT_RE = /<uriobject\b[\s\S]*?<\/uriobject>/gi;
const CARDS_UNSUPPORTED_RE =
  /Card\s*-\s*access it on\s+(?:<a\b[^>]*>)?https?:\/\/go\.skype\.com\/cards\.unsupported\.?(?:<\/a>)?\.?/gi;
const HTML_TAG_RE =
  /<\/?(?:p|div|br|span|a|b|strong|i|em|u|s|del|ul|ol|li|h[1-6]|pre|code|blockquote|table|tr|td|th|img)\b[^>]*>/i;
const AUDIO_CARD_TYPE = "application/vnd.microsoft.card.audio";
const ADAPTIVE_CARD_TYPE = "application/vnd.microsoft.card.adaptive";
const CONNECTOR_CARD_TYPE = "application/vnd.microsoft.teams.card.o365connector";

/** Parsed text blocks and embedded images from any Teams cards in a message. */
export interface ParsedTeamsCards {
  readonly hasCards: boolean;
  readonly blocks: ReadonlyArray<ChatBodyBlock>;
  readonly files: ReadonlyArray<ParsedChatFile>;
}

interface CardAttachment {
  readonly contentType: string;
  readonly content: Record<string, unknown>;
}

interface ExtractedCards {
  readonly text: string;
  readonly summary: string;
  readonly attachments: ReadonlyArray<CardAttachment>;
}

function toAttachment(raw: Record<string, unknown>): CardAttachment | undefined {
  const contentType = asString(raw["contentType"]).toLowerCase();
  if (contentType === AUDIO_CARD_TYPE) return undefined;
  const rawContent = raw["content"];
  const content =
    typeof rawContent === "string"
      ? asRecord(parseJsonSafe<unknown>(rawContent, {}))
      : asRecord(rawContent);
  if (Object.keys(content).length === 0) return undefined;
  return { contentType, content };
}

function decodeSwiftPayload(encoded: string): Record<string, unknown> {
  try {
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    return asRecord(parseJsonSafe<unknown>(decoded, {}));
  } catch {
    return {};
  }
}

function extractCards(raw: Record<string, unknown>): ExtractedCards {
  const content = asString(raw["content"]);
  const attachments: Array<CardAttachment> = [];
  const texts: Array<string> = [];
  const summaries: Array<string> = [];
  for (const match of content.matchAll(SWIFT_B64_RE)) {
    const encoded = match[1];
    if (encoded === undefined) continue;
    const payload = decodeSwiftPayload(encoded);
    const text = asString(payload["text"]).trim();
    const summary = asString(payload["summary"]).trim();
    if (text.length > 0) texts.push(text);
    if (summary.length > 0) summaries.push(summary);
    for (const item of asCardRecords(payload["attachments"])) {
      const attachment = toAttachment(item);
      if (attachment !== undefined) attachments.push(attachment);
    }
  }
  const properties = asRecord(raw["properties"]);
  for (const item of asCardRecords(properties["cards"])) {
    const attachment = toAttachment(item);
    if (attachment !== undefined) attachments.push(attachment);
  }
  return { text: texts.join("\n"), summary: summaries.join("\n"), attachments };
}

function appendBlocks(body: ChatBodyBuilder, blocks: ReadonlyArray<ChatBodyBlock>): void {
  for (const block of blocks) {
    if (!body.isAtLineStart(block.kind)) body.append(block.kind, "\n");
    for (const { text: spanText, ...style } of block.spans) {
      body.append(block.kind, spanText, style);
    }
  }
}

function appendRichOrMarkdown(body: ChatBodyBuilder, text: string): void {
  const trimmed = text.trim();
  if (trimmed.length === 0) return;
  if (HTML_TAG_RE.test(trimmed)) {
    appendBlocks(body, parseTeamsHtml(trimmed, new Map()));
    return;
  }
  appendCardLine(body, trimmed);
}

function appendConnectorCard(body: ChatBodyBuilder, card: Record<string, unknown>): void {
  appendCardLine(body, asString(card["title"]), { bold: true });
  appendRichOrMarkdown(body, asString(card["text"]));
  for (const section of asCardRecords(card["sections"])) {
    appendCardLine(body, asString(section["title"]), { bold: true });
    appendCardLine(body, asString(section["activityTitle"]), { bold: true });
    appendCardLine(body, asString(section["activitySubtitle"]), { italic: true });
    appendRichOrMarkdown(body, asString(section["activityText"]));
    appendRichOrMarkdown(body, asString(section["text"]));
    appendCardFactSet(body, asCardRecords(section["facts"]));
  }
  for (const action of asCardRecords(card["potentialAction"])) {
    const url = asString(asCardRecords(action["targets"])[0]?.["uri"]);
    appendCardLinkLine(body, asString(action["name"]), url);
  }
}

function appendLegacyCard(body: ChatBodyBuilder, card: Record<string, unknown>): void {
  appendCardLine(body, asString(card["title"]), { bold: true });
  appendCardLine(body, asString(card["subtitle"]), { italic: true });
  appendRichOrMarkdown(body, asString(card["text"]));
  for (const button of asCardRecords(card["buttons"])) {
    if (asString(button["type"]).toLowerCase() === "openurl") {
      appendCardLinkLine(body, asString(button["title"]), asString(button["value"]));
    }
  }
}

function appendAttachmentCard(body: ChatBodyBuilder, attachment: CardAttachment): void {
  const { contentType, content } = attachment;
  if (contentType === ADAPTIVE_CARD_TYPE || asString(content["type"]) === "AdaptiveCard") {
    const cardBody = new ChatBodyBuilder();
    appendAdaptiveCard(cardBody, content, 0);
    const blocks = cardBody.build();
    if (blocks.length > 0) appendBlocks(body, blocks);
    else appendCardLine(body, asString(content["fallbackText"]));
    return;
  }
  if (contentType === CONNECTOR_CARD_TYPE) {
    appendConnectorCard(body, content);
    return;
  }
  appendLegacyCard(body, content);
}

/** Strips Skype's legacy card wrapper and boilerplate fallback link from raw message HTML. */
export function stripTeamsCardFallbackHtml(html: string): string {
  return html
    .replace(URI_OBJECT_RE, "")
    .replace(SWIFT_TAG_RE, "")
    .replace(CARDS_UNSUPPORTED_RE, "")
    .trim();
}

function buildCardBlocks(extracted: ExtractedCards): ReadonlyArray<ChatBodyBlock> {
  const body = new ChatBodyBuilder();
  appendRichOrMarkdown(body, extracted.text);
  for (const attachment of extracted.attachments) appendAttachmentCard(body, attachment);
  const blocks = body.build();
  if (blocks.length > 0) return blocks;
  if (extracted.summary.length > 0) {
    appendCardLine(body, extracted.summary);
    return body.build();
  }
  return [];
}

function buildCardFiles(extracted: ExtractedCards): ReadonlyArray<ParsedChatFile> {
  const found: Array<{ readonly url: string; readonly alt: string }> = [];
  for (const { content } of extracted.attachments) {
    collectAdaptiveCardImages(asCardRecords(content["body"]), found);
    for (const img of asCardRecords(content["images"])) {
      const url = asString(img["url"]).trim();
      if (url.length > 0) found.push({ url, alt: asString(img["alt"]).trim() });
    }
  }
  return found
    .filter(({ url }) => isKeptByTeams(url) || isPublicPicture(url))
    .map(({ url, alt }, index) => ({
      externalId: `card-img-${String(index)}`,
      name: alt.length > 0 ? alt : "Image",
      mimeType: "image/*",
      sizeBytes: 0,
      place: { url, previewUrl: url },
    }));
}

/** Parses Adaptive, Hero, Thumbnail, Flex, and Connector cards and their images from a message. */
export function parseTeamsCards(raw: Record<string, unknown>): ParsedTeamsCards {
  const extracted = extractCards(raw);
  const hasCards =
    extracted.attachments.length > 0 || extracted.text.length > 0 || extracted.summary.length > 0;
  if (!hasCards) return { hasCards: false, blocks: [], files: [] };
  return {
    hasCards: true,
    blocks: buildCardBlocks(extracted),
    files: buildCardFiles(extracted),
  };
}

/** Lists Teams containers that still hold legacy `cards.unsupported` fallback items to re-sync. */
export function listStaleTeamsCardContainers(
  store: StoreDb,
  accountId: string,
): ReadonlySet<string> {
  const rows = sqlAll<{ readonly container_id: string }>(
    store.db,
    `SELECT DISTINCT container_id FROM items
     WHERE account_id = ? AND source = 'teams' AND snippet LIKE '%go.skype.com/cards.unsupported%'`,
    accountId,
  );
  return new Set(rows.map((row) => row.container_id));
}
