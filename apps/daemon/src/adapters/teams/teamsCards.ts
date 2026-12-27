import type { ChatBodyBlock } from "@airdust/contracts";

import { parseJsonSafe } from "../../store/queryRows.ts";
import { ChatBodyBuilder } from "../chatBody.ts";
import type { ParsedChatFile } from "../chatMessage.ts";
import { asRecord, asString } from "../jsonValue.ts";
import {
  appendAdaptiveCard,
  appendCardFactSet,
  appendCardLinkLine,
  asCardRecords,
  collectAdaptiveCardRootImages,
} from "./teamsAdaptiveCard.ts";
import { appendCardLine } from "./teamsCardMarkdown.ts";
import { parseTeamsHtml } from "./teamsHtml.ts";
import { isKeptByTeams, isPublicPicture } from "./teamsMedia.ts";

const SWIFT_B64_RE = /<swift\b[^>]*\bb64=["']([^"']+)["'][^>]*\/?>/gi;
const SWIFT_TAG_RE = /<swift\b[^>]*\/>|<swift\b[^>]*>[\s\S]*?<\/swift>|<swift\b[^>]*>/gi;
const URI_OBJECT_RE = /<uriobject\b[\s\S]*?<\/uriobject>/gi;
const INLINE_CARD_SEGMENT_RE =
  /<uriobject\b[\s\S]*?<\/uriobject>|<swift\b[^>]*\/>|<swift\b[^>]*>[\s\S]*?<\/swift>|<swift\b[^>]*>/gi;
const CARDS_UNSUPPORTED_RE =
  /Card\s*-\s*access it on\s+(?:<a\b[^>]*href=["']https?:\/\/go\.skype\.com\/cards\.unsupported\.?["'][^>]*>[\s\S]*?<\/a>|https?:\/\/go\.skype\.com\/cards\.unsupported\.?)\.?/gi;
const HTML_TAG_RE =
  /<\/?(?:p|div|br|span|a|b|strong|i|em|u|s|del|ul|ol|li|h[1-6]|pre|code|blockquote|table|tr|td|th|img)\b[^>]*>/i;
const AUTOLINK_RE = /<(https?:\/\/[^>\s]+)>/g;
const AT_MENTION_RE = /<at>([^<]+)<\/at>/gi;
const AUDIO_CARD_TYPE = "application/vnd.microsoft.card.audio";
const ADAPTIVE_CARD_TYPE = "application/vnd.microsoft.card.adaptive";
const CONNECTOR_CARD_TYPE = "application/vnd.microsoft.teams.card.o365connector";

/** Parsed text blocks and embedded images from any Teams cards in a message. */
export interface ParsedTeamsCards {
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

function extractSwiftCards(html: string): ExtractedCards {
  const attachments: Array<CardAttachment> = [];
  const texts: Array<string> = [];
  const summaries: Array<string> = [];
  for (const match of html.matchAll(SWIFT_B64_RE)) {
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
  return { text: texts.join("\n"), summary: summaries.join("\n"), attachments };
}

function extractPropertyCards(raw: Record<string, unknown>): ReadonlyArray<CardAttachment> {
  const properties = asRecord(raw["properties"]);
  const attachments: Array<CardAttachment> = [];
  for (const item of asCardRecords(properties["cards"])) {
    const attachment = toAttachment(item);
    if (attachment !== undefined) attachments.push(attachment);
  }
  return attachments;
}

function appendBlocks(body: ChatBodyBuilder, blocks: ReadonlyArray<ChatBodyBlock>): void {
  for (const block of blocks) {
    if (!body.isAtLineStart(block.kind)) body.append(block.kind, "\n");
    for (const { text: spanText, ...style } of block.spans) {
      body.append(block.kind, spanText, style);
    }
  }
}

function normalizeMixedHtml(html: string): string {
  return html
    .replace(AUTOLINK_RE, (_, url: string) => `<a href="${url}">${url}</a>`)
    .replace(
      AT_MENTION_RE,
      (_, name: string) => `<span itemtype="http://schema.skype.com/Mention">${name}</span>`,
    );
}

function appendRichOrMarkdown(body: ChatBodyBuilder, text: string): void {
  const trimmed = text.trim();
  if (trimmed.length === 0) return;
  if (HTML_TAG_RE.test(trimmed)) {
    appendBlocks(body, parseTeamsHtml(normalizeMixedHtml(trimmed), new Map()));
    return;
  }
  appendCardLine(body, trimmed);
}

function pickConnectorTargetUrl(action: Record<string, unknown>): string {
  const targets = asCardRecords(action["targets"]);
  const desktop = targets.find((target) => asString(target["os"]).toLowerCase() === "default");
  return asString((desktop ?? targets[0])?.["uri"]);
}

function appendConnectorActions(body: ChatBodyBuilder, raw: unknown): void {
  for (const action of asCardRecords(raw)) {
    appendCardLinkLine(body, asString(action["name"]), pickConnectorTargetUrl(action));
  }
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
    appendConnectorActions(body, section["potentialAction"]);
  }
  appendConnectorActions(body, card["potentialAction"]);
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

function pushCardImage(
  out: Array<{ readonly url: string; readonly alt: string }>,
  rawUrl: unknown,
  rawAlt: unknown,
): void {
  const url = asString(rawUrl).trim();
  if (url.length > 0) out.push({ url, alt: asString(rawAlt).trim() });
}

function collectAttachmentImages(
  attachment: CardAttachment,
): ReadonlyArray<{ readonly url: string; readonly alt: string }> {
  const { content } = attachment;
  const found: Array<{ readonly url: string; readonly alt: string }> = [];
  collectAdaptiveCardRootImages(content, found);
  for (const img of asCardRecords(content["images"])) {
    pushCardImage(found, img["url"] ?? img["image"], img["alt"] ?? img["title"]);
  }
  for (const section of asCardRecords(content["sections"])) {
    const hero = asRecord(section["heroImage"]);
    pushCardImage(found, hero["image"] ?? hero["url"], hero["title"]);
    pushCardImage(found, section["activityImage"], section["activityTitle"]);
    for (const img of asCardRecords(section["images"])) {
      pushCardImage(found, img["image"] ?? img["url"], img["title"] ?? img["alt"]);
    }
  }
  return found;
}

function toCardFile(
  entry: { readonly url: string; readonly alt: string },
  index: number,
): ParsedChatFile | undefined {
  const isDirect = isKeptByTeams(entry.url) || isPublicPicture(entry.url);
  if (!isDirect && !entry.url.startsWith("https://")) return undefined;
  return {
    externalId: `card-img-${String(index)}`,
    name: entry.alt.length > 0 ? entry.alt : "Image",
    mimeType: "image/*",
    sizeBytes: 0,
    place: isDirect ? { url: entry.url, previewUrl: entry.url } : { webUrl: entry.url },
  };
}

function appendAttachmentCard(body: ChatBodyBuilder, attachment: CardAttachment): void {
  const { contentType, content } = attachment;
  if (contentType === ADAPTIVE_CARD_TYPE || asString(content["type"]) === "AdaptiveCard") {
    const cardBody = new ChatBodyBuilder();
    appendAdaptiveCard(cardBody, content, 0);
    const blocks = cardBody.build();
    const hasImages = collectAttachmentImages(attachment).some(
      ({ url }) => isKeptByTeams(url) || isPublicPicture(url) || url.startsWith("https://"),
    );
    if (blocks.length > 0) appendBlocks(body, blocks);
    else if (!hasImages) appendCardLine(body, asString(content["fallbackText"]));
    return;
  }
  if (contentType === CONNECTOR_CARD_TYPE) {
    appendConnectorCard(body, content);
    return;
  }
  appendLegacyCard(body, content);
}

function buildExtractedBlocks(extracted: ExtractedCards): ReadonlyArray<ChatBodyBlock> {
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

function buildFilesFromAttachments(
  attachments: ReadonlyArray<CardAttachment>,
  startIndex: number,
): ReadonlyArray<ParsedChatFile> {
  const files: Array<ParsedChatFile> = [];
  for (const attachment of attachments) {
    for (const entry of collectAttachmentImages(attachment)) {
      const file = toCardFile(entry, startIndex + files.length);
      if (file !== undefined) files.push(file);
    }
  }
  return files;
}

function stripFallbackText(html: string): string {
  return html
    .replace(URI_OBJECT_RE, "")
    .replace(SWIFT_TAG_RE, "")
    .replace(CARDS_UNSUPPORTED_RE, "")
    .trim();
}

/** Parses inline `<Swift>` cards and `properties.cards` while preserving text ordering. */
export function parseTeamsMessageCards(
  raw: Record<string, unknown>,
  people: ReadonlyMap<string, string>,
): ParsedTeamsCards | undefined {
  const content = asString(raw["content"]);
  const blocks: Array<ChatBodyBlock> = [];
  const files: Array<ParsedChatFile> = [];
  const inlineKeys = new Set<string>();
  const propAttachments = extractPropertyCards(raw);
  const hasAnyPropCard = propAttachments.length > 0;
  let hasRenderedCard = false;
  let lastIndex = 0;

  for (const match of content.matchAll(INLINE_CARD_SEGMENT_RE)) {
    const start = match.index;
    const before = stripFallbackText(content.slice(lastIndex, start));
    if (before.length > 0) blocks.push(...parseTeamsHtml(before, people));
    const extracted = extractSwiftCards(match[0]);
    const segBlocks = buildExtractedBlocks(extracted);
    const segFiles = buildFilesFromAttachments(extracted.attachments, files.length);
    if (segBlocks.length > 0 || segFiles.length > 0) {
      hasRenderedCard = true;
      for (const att of extracted.attachments) inlineKeys.add(JSON.stringify(att));
      blocks.push(...segBlocks);
      files.push(...segFiles);
    } else {
      const fallbackHtml = hasAnyPropCard ? stripFallbackText(match[0]) : match[0];
      if (fallbackHtml.length > 0) blocks.push(...parseTeamsHtml(fallbackHtml, people));
    }
    lastIndex = start + match[0].length;
  }

  const extraProps = propAttachments.filter((att) => !inlineKeys.has(JSON.stringify(att)));
  const propBlocks = buildExtractedBlocks({ text: "", summary: "", attachments: extraProps });
  const propFiles = buildFilesFromAttachments(extraProps, files.length);
  if (!hasRenderedCard && propBlocks.length === 0 && propFiles.length === 0) return undefined;

  const cleanTail = stripFallbackText(content.slice(lastIndex));
  if (cleanTail.length > 0) blocks.push(...parseTeamsHtml(cleanTail, people));
  blocks.push(...propBlocks);
  files.push(...propFiles);
  return { blocks, files };
}
