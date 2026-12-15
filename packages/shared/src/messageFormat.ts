import * as HtmlParser from "htmlparser2";

import type { ConversationKind, MessageMention, MessageQuote } from "@teamdust/contracts";

const BLOCK_TAGS = new Set(["p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"]);
const IGNORED_TAGS = new Set(["script", "style"]);

/** Converts Teams HTML message content to readable plain text without a DOM. */
export function htmlToPlainText(html: string): string {
  if (html.length === 0) return "";
  let output = "";
  let ignoredDepth = 0;

  const parser = new HtmlParser.Parser(
    {
      onopentag(name) {
        const tag = name.toLowerCase();
        if (IGNORED_TAGS.has(tag)) {
          ignoredDepth += 1;
          return;
        }
        if (ignoredDepth > 0) return;
        if (tag === "br") {
          output += "\n";
        } else if (tag === "li" && output.length > 0 && !output.endsWith("\n")) {
          output += "\n";
        }
      },
      ontext(text) {
        if (ignoredDepth > 0) return;
        output += text;
      },
      onclosetag(name) {
        const tag = name.toLowerCase();
        if (IGNORED_TAGS.has(tag)) {
          ignoredDepth = Math.max(0, ignoredDepth - 1);
          return;
        }
        if (ignoredDepth > 0) return;
        if (BLOCK_TAGS.has(tag) && output.length > 0 && !output.endsWith("\n")) {
          output += "\n";
        }
      },
    },
    { decodeEntities: true },
  );

  parser.write(html);
  parser.end();

  return output
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Normalizes text into a compact single-line preview snippet. */
export function normalizePreviewText(text: string, maxLength = 140): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

/** Extracts an optional Skype/Teams reply blockquote and the remaining body text. */
export function extractQuoteAndBody(html: string): {
  readonly quote: MessageQuote | null;
  readonly bodyText: string;
} {
  if (!html.includes("<blockquote")) {
    return { quote: null, bodyText: htmlToPlainText(html) };
  }

  let quoteDepth = 0;
  let inAuthor = false;
  let inQuoteBody = false;
  let quoteAuthor = "";
  let quoteBody = "";
  let quoteMessageId: string | null = null;
  let bodyText = "";

  const parser = new HtmlParser.Parser(
    {
      onopentag(name, attribs) {
        const tag = name.toLowerCase();
        if (tag === "blockquote") {
          quoteDepth += 1;
          if (quoteDepth === 1 && typeof attribs.itemid === "string" && attribs.itemid.length > 0) {
            quoteMessageId = attribs.itemid;
          }
          return;
        }
        if (quoteDepth > 0) {
          if (attribs.itemprop === "mri" || tag === "strong") {
            inAuthor = true;
          } else if (attribs.itemprop === "copymessagepiece" || tag === "p") {
            inQuoteBody = true;
          }
          return;
        }
        if (tag === "br") {
          bodyText += "\n";
        }
      },
      ontext(text) {
        if (quoteDepth > 0) {
          if (inAuthor) {
            quoteAuthor += text;
          } else if (inQuoteBody || quoteAuthor.length > 0) {
            quoteBody += text;
          } else {
            quoteBody += text;
          }
          return;
        }
        bodyText += text;
      },
      onclosetag(name) {
        const tag = name.toLowerCase();
        if (tag === "blockquote" && quoteDepth > 0) {
          quoteDepth -= 1;
          inAuthor = false;
          inQuoteBody = false;
          return;
        }
        if (quoteDepth > 0) {
          if (tag === "strong") inAuthor = false;
          if (tag === "p") inQuoteBody = false;
          return;
        }
        if (BLOCK_TAGS.has(tag) && bodyText.length > 0 && !bodyText.endsWith("\n")) {
          bodyText += "\n";
        }
      },
    },
    { decodeEntities: true },
  );

  parser.write(html);
  parser.end();

  const cleanedQuoteBody = normalizePreviewText(quoteBody, 240);
  const cleanedAuthor = quoteAuthor.trim() || "Quoted message";
  const quote: MessageQuote | null =
    cleanedQuoteBody.length > 0
      ? {
          messageId: quoteMessageId,
          authorName: cleanedAuthor,
          content: cleanedQuoteBody,
          timestamp: null,
        }
      : null;

  return {
    quote,
    bodyText: bodyText.replace(/\u00a0/g, " ").trim(),
  };
}

/** Escapes text for safe insertion inside Teams HTML payloads. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Builds a Teams RichText/Html blockquote reply wrapping a quoted message. */
export function buildQuoteReplyHtml(options: {
  readonly quoteMessageId: string;
  readonly quoteAuthorName: string;
  readonly quoteText: string;
  readonly replyHtml: string;
}): string {
  const safeId = escapeHtml(options.quoteMessageId);
  const safeAuthor = escapeHtml(options.quoteAuthorName);
  const safeQuote = escapeHtml(normalizePreviewText(options.quoteText, 240));
  return `<blockquote itemscope="" itemtype="http://schema.skype.com/Reply" itemid="${safeId}"><strong itemprop="mri">${safeAuthor}</strong><p itemprop="copymessagepiece">${safeQuote}</p></blockquote><p>${options.replyHtml}</p>`;
}

/** Builds Teams mention payload entries for outgoing messages. */
export function buildTeamsMentionsPayload(
  mentions: ReadonlyArray<MessageMention>,
): ReadonlyArray<Record<string, unknown>> {
  return mentions.map((mention, index) => ({
    "@type": "http://schema.skype.com/Mention",
    itemid: String(index),
    mri: mention.mri,
    mentionType: "person",
    displayName: mention.displayName,
  }));
}

/** Parses a Teams `consumptionhorizon` string (`originalArrival;readAt;lastMsgId`) into ms epoch. */
export function parseConsumptionHorizonMs(horizon: string | null | undefined): number {
  if (!horizon) return 0;
  const firstSegment = horizon.split(";")[0]?.trim() ?? "";
  const parsed = Number(firstSegment);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** Determines conversation kind from Teams thread id and thread properties. */
export function classifyConversationKind(options: {
  readonly id: string;
  readonly threadType?: string | undefined;
  readonly isChannel?: boolean | undefined;
}): ConversationKind {
  if (options.isChannel) return "channel";
  const threadType = options.threadType?.toLowerCase() ?? "";
  if (threadType === "topic" || threadType === "space") return "channel";
  if (threadType === "meeting") return "meeting";
  if (options.id.includes("@unq.gbl.spaces")) return "dm";
  if (options.id.includes("meeting_")) return "meeting";
  if (options.id.endsWith("@thread.tacv2")) return "channel";
  return "group";
}

/** Returns true when a Teams system conversation should be hidden from the main chat list. */
export function isSystemNoiseConversation(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    lower.startsWith("48:notes") ||
    lower.startsWith("48:calllogs") ||
    lower.startsWith("48:notifications") ||
    lower.startsWith("48:annotations")
  );
}
