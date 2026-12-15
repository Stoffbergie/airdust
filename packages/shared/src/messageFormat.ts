import * as HtmlParser from "htmlparser2";

import type {
  ConversationKind,
  MessageAttachment,
  MessageCard,
  MessageMention,
  MessageQuote,
} from "@teamdust/contracts";

const BLOCK_TAGS = new Set(["p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"]);
const IGNORED_TAGS = new Set(["script", "style", "iframe", "object", "embed", "svg", "noscript"]);

/** Maximum attachment upload size (25 MB) enforced across client and server. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** Formats a byte length into a concise human-readable file size. */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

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
    .replaceAll("\u00a0", " ")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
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
  let inReplyQuote = false;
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
          const isSkypeReply =
            attribs.itemtype === "http://schema.skype.com/Reply" ||
            (typeof attribs.itemid === "string" && attribs.itemid.length > 0);
          if (!inReplyQuote && isSkypeReply) {
            inReplyQuote = true;
            quoteDepth = 1;
            if (typeof attribs.itemid === "string" && attribs.itemid.length > 0) {
              quoteMessageId = attribs.itemid;
            }
            return;
          }
          if (inReplyQuote) {
            quoteDepth += 1;
            return;
          }
        }
        if (inReplyQuote) {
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
        if (inReplyQuote) {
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
        if (tag === "blockquote" && inReplyQuote) {
          quoteDepth -= 1;
          if (quoteDepth <= 0) {
            inReplyQuote = false;
            quoteDepth = 0;
            inAuthor = false;
            inQuoteBody = false;
          }
          return;
        }
        if (inReplyQuote) {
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

const VOID_HTML_TAGS = new Set(["br", "hr", "img", "input", "meta", "link", "wbr"]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function serializeOpenTag(name: string, attribs: Record<string, string>): string {
  const attrParts: Array<string> = [];
  for (const [key, value] of Object.entries(attribs)) {
    attrParts.push(`${key}="${escapeHtml(value)}"`);
  }
  const suffix = VOID_HTML_TAGS.has(name.toLowerCase()) ? " /" : "";
  return attrParts.length > 0 ? `<${name} ${attrParts.join(" ")}${suffix}>` : `<${name}${suffix}>`;
}

/**
 * Rewrites `@DisplayName` occurrences in HTML text nodes into Teams' native `<span
 * itemtype="http://schema.skype.com/Mention" itemid="N">@Name</span>` markup and returns the
 * ordered mentions whose indices match `buildTeamsMentionsPayload`.
 */
export function injectTeamsMentionMarkup(
  html: string,
  mentions: ReadonlyArray<MessageMention>,
): {
  readonly html: string;
  readonly activeMentions: ReadonlyArray<MessageMention>;
} {
  if (mentions.length === 0 || html.length === 0) {
    return { html, activeMentions: [] };
  }

  const deduped: Array<MessageMention> = [];
  const seenMri = new Set<string>();
  for (const mention of mentions) {
    const trimmedName = mention.displayName.trim();
    if (trimmedName.length === 0 || seenMri.has(mention.mri)) continue;
    seenMri.add(mention.mri);
    deduped.push({ mri: mention.mri, displayName: trimmedName });
  }
  if (deduped.length === 0) {
    return { html, activeMentions: [] };
  }

  const sortedByLength = [...deduped].sort((a, b) => b.displayName.length - a.displayName.length);
  const pattern = new RegExp(
    `(?:${sortedByLength.map((m) => `@${escapeRegExp(m.displayName)}`).join("|")})(?![\\p{L}\\p{N}_])`,
    "giu",
  );
  const lookupByLower = new Map(sortedByLength.map((m) => [m.displayName.toLowerCase(), m]));

  const activeMentions: Array<MessageMention> = [];
  const activeIndexByMri = new Map<string, number>();

  const registerMention = (mention: MessageMention): number => {
    const existing = activeIndexByMri.get(mention.mri);
    if (existing !== undefined) return existing;
    const nextIndex = activeMentions.length;
    activeMentions.push(mention);
    activeIndexByMri.set(mention.mri, nextIndex);
    return nextIndex;
  };

  let output = "";
  let skipDepth = 0;
  let inExistingMention = false;
  let mentionSpanDepth = 0;

  const parser = new HtmlParser.Parser(
    {
      onopentag(name, attribs) {
        const tag = name.toLowerCase();
        if (tag === "code" || tag === "pre") {
          skipDepth += 1;
        }
        if (tag === "span" && attribs.itemtype === "http://schema.skype.com/Mention") {
          inExistingMention = true;
          mentionSpanDepth = 1;
          const itemId = Number(attribs.itemid);
          const candidate =
            Number.isInteger(itemId) && itemId >= 0 && itemId < deduped.length
              ? deduped[itemId]
              : undefined;
          if (candidate !== undefined) {
            const idx = registerMention(candidate);
            output += serializeOpenTag(name, { ...attribs, itemid: String(idx) });
            return;
          }
        } else if (inExistingMention && tag === "span") {
          mentionSpanDepth += 1;
        }
        output += serializeOpenTag(name, attribs);
      },
      ontext(text) {
        if (skipDepth > 0 || inExistingMention) {
          output += escapeHtml(text);
          return;
        }
        let lastIndex = 0;
        pattern.lastIndex = 0;
        let match = pattern.exec(text);
        while (match !== null) {
          const matchedText = match[0];
          const matchStart = match.index;
          const prevChar = matchStart > 0 ? (text[matchStart - 1] ?? "") : "";
          const validBoundary = prevChar === "" || /[\s([{"',;:!?]/.test(prevChar);
          const candidate = lookupByLower.get(matchedText.slice(1).toLowerCase());
          if (validBoundary && candidate !== undefined) {
            output += escapeHtml(text.slice(lastIndex, matchStart));
            const index = registerMention(candidate);
            output += `<span itemtype="http://schema.skype.com/Mention" itemid="${index}">@${escapeHtml(candidate.displayName)}</span>`;
            lastIndex = matchStart + matchedText.length;
          }
          match = pattern.exec(text);
        }
        output += escapeHtml(text.slice(lastIndex));
      },
      onclosetag(name) {
        const tag = name.toLowerCase();
        if (VOID_HTML_TAGS.has(tag)) return;
        if (tag === "code" || tag === "pre") {
          skipDepth = Math.max(0, skipDepth - 1);
        }
        if (inExistingMention && tag === "span") {
          mentionSpanDepth -= 1;
          if (mentionSpanDepth <= 0) {
            inExistingMention = false;
            mentionSpanDepth = 0;
          }
        }
        output += `</${name}>`;
      },
    },
    { decodeEntities: true },
  );

  parser.write(html);
  parser.end();

  return { html: output, activeMentions };
}

function safeForwardHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Builds a Teams RichText/Html payload for forwarding an existing message with attachments and
 * cards.
 */
export function buildForwardedMessageHtml(options: {
  readonly originalAuthor: string;
  readonly sourceTitle: string;
  readonly originalText: string;
  readonly originalSubject?: string | null | undefined;
  readonly attachments?: ReadonlyArray<MessageAttachment> | undefined;
  readonly cards?: ReadonlyArray<MessageCard> | undefined;
  readonly comment?: string | undefined;
}): string {
  const safeAuthor = escapeHtml(options.originalAuthor);
  const safeSource = escapeHtml(options.sourceTitle);
  const subjectTrimmed = options.originalSubject?.trim() ?? "";
  const bodyTrimmed = options.originalText.trim();
  const commentTrimmed = options.comment?.trim() ?? "";
  const commentHtml =
    commentTrimmed.length > 0
      ? `<p>${escapeHtml(commentTrimmed).replaceAll("\n", "<br/>")}</p>`
      : "";

  const parts: Array<string> = [
    `<p><strong>Forwarded from ${safeAuthor}</strong> · ${safeSource}</p>`,
  ];
  if (subjectTrimmed.length > 0) {
    parts.push(`<p><strong>${escapeHtml(subjectTrimmed)}</strong></p>`);
  }
  if (bodyTrimmed.length > 0) {
    parts.push(`<p>${escapeHtml(bodyTrimmed).replaceAll("\n", "<br/>")}</p>`);
  }
  for (const card of options.cards ?? []) {
    const label = card.title || card.summary || card.actions[0]?.title;
    const prefix = card.provider ? `${card.provider}: ` : "";
    const firstActionUrl = card.actions.length > 0 ? safeForwardHref(card.actions[0]!.url) : null;
    if (label && firstActionUrl !== null) {
      parts.push(
        `<p>${escapeHtml(prefix)}<a href="${escapeHtml(firstActionUrl)}">${escapeHtml(label)}</a></p>`,
      );
    } else if (label) {
      parts.push(`<p>${escapeHtml(`${prefix}${label}`)}</p>`);
    }
  }
  for (const att of options.attachments ?? []) {
    const safeUrl = safeForwardHref(att.url);
    if (safeUrl !== null) {
      parts.push(`<p>Attachment: <a href="${escapeHtml(safeUrl)}">${escapeHtml(att.name)}</a></p>`);
    } else {
      parts.push(`<p>Attachment: ${escapeHtml(att.name)}</p>`);
    }
  }
  return `${commentHtml}<blockquote>${parts.join("")}</blockquote>`;
}

/** Parses a Teams `consumptionhorizon` string (`originalArrival;readAt;lastMsgId`) into ms epoch. */
export function parseConsumptionHorizonMs(horizon: string | null | undefined): number {
  if (!horizon) return 0;
  const firstSegment = horizon.split(";")[0]?.trim() ?? "";
  const parsed = Number(firstSegment);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Parses the second `readAt` segment of a Teams `consumptionhorizon` string
 * (`originalArrival;readAt;lastMsgId`).
 */
export function parseConsumptionHorizonReadAtMs(horizon: string | null | undefined): number | null {
  if (!horizon) return null;
  const secondSegment = horizon.split(";")[1]?.trim() ?? "";
  if (secondSegment.length === 0) return null;
  const parsed = Number(secondSegment);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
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
