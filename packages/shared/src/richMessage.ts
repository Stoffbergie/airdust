import * as HtmlParser from "htmlparser2";

import type {
  AdaptiveCardAction,
  AdaptiveCardBlock,
  AdaptiveCardFact,
  AdaptiveCardTone,
  MessageCard,
  MessageMention,
} from "@teamdust/contracts";

import { htmlToPlainText } from "./messageFormat.ts";

export type RichNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "lineBreak" }
  | { readonly kind: "horizontalRule" }
  | { readonly kind: "bold"; readonly children: ReadonlyArray<RichNode> }
  | { readonly kind: "italic"; readonly children: ReadonlyArray<RichNode> }
  | { readonly kind: "strike"; readonly children: ReadonlyArray<RichNode> }
  | { readonly kind: "underline"; readonly children: ReadonlyArray<RichNode> }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "codeBlock"; readonly code: string; readonly language: string | null }
  | { readonly kind: "link"; readonly href: string; readonly children: ReadonlyArray<RichNode> }
  | {
      readonly kind: "mention";
      readonly label: string;
      readonly mri: string | null;
      readonly itemId: string | null;
    }
  | { readonly kind: "image"; readonly src: string; readonly alt: string }
  | { readonly kind: "paragraph"; readonly children: ReadonlyArray<RichNode> }
  | {
      readonly kind: "heading";
      readonly level: 1 | 2 | 3;
      readonly children: ReadonlyArray<RichNode>;
    }
  | { readonly kind: "blockquote"; readonly children: ReadonlyArray<RichNode> }
  | {
      readonly kind: "list";
      readonly ordered: boolean;
      readonly items: ReadonlyArray<ReadonlyArray<RichNode>>;
    }
  | {
      readonly kind: "table";
      readonly rows: ReadonlyArray<{
        readonly header: boolean;
        readonly cells: ReadonlyArray<ReadonlyArray<RichNode>>;
      }>;
    };

export interface SmartLinkInfo {
  readonly provider: string;
  readonly label: string;
  readonly detail: string | null;
  readonly host: string;
}

export type CardInlineNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "bold"; readonly text: string }
  | { readonly kind: "italic"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "link"; readonly label: string; readonly href: string };

const DROP_SUBTREE_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "noscript",
  "template",
  "attachment",
]);

const SAFE_DATA_IMAGE_PATTERN = /^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
const BARE_URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/gi;

/** Validates and normalizes an external link URL against a strict protocol allowlist. */
export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:"
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/** Validates an image source URL, permitting only HTTP(S) or raster base64 data URIs (never SVG). */
export function sanitizeImageUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (SAFE_DATA_IMAGE_PATTERN.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function splitBareUrls(text: string): ReadonlyArray<RichNode> {
  if (!text.includes("http://") && !text.includes("https://")) {
    return [{ kind: "text", text }];
  }
  const nodes: Array<RichNode> = [];
  let lastIndex = 0;
  BARE_URL_PATTERN.lastIndex = 0;
  let match = BARE_URL_PATTERN.exec(text);
  while (match !== null) {
    let rawUrl = match[0];
    while (rawUrl.length > 0 && /[.,;:!?)]$/.test(rawUrl)) {
      if (rawUrl.endsWith(")")) {
        const opens = (rawUrl.match(/\(/g) ?? []).length;
        const closes = (rawUrl.match(/\)/g) ?? []).length;
        if (closes <= opens) break;
      }
      rawUrl = rawUrl.slice(0, -1);
    }
    const safeHref = sanitizeExternalUrl(rawUrl);
    if (safeHref !== null) {
      if (match.index > lastIndex) {
        nodes.push({ kind: "text", text: text.slice(lastIndex, match.index) });
      }
      nodes.push({
        kind: "link",
        href: safeHref,
        children: [{ kind: "text", text: rawUrl }],
      });
      lastIndex = match.index + rawUrl.length;
    }
    match = BARE_URL_PATTERN.exec(text);
  }
  if (lastIndex < text.length) {
    nodes.push({ kind: "text", text: text.slice(lastIndex) });
  }
  return nodes.length > 0 ? nodes : [{ kind: "text", text }];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function linkifyMentionsInText(
  text: string,
  mentions: ReadonlyArray<MessageMention>,
): ReadonlyArray<RichNode> {
  if (mentions.length === 0 || !text.includes("@")) {
    return splitBareUrls(text);
  }
  const sorted = [...mentions]
    .filter((m) => m.displayName.trim().length > 0)
    .sort((a, b) => b.displayName.length - a.displayName.length);
  if (sorted.length === 0) return splitBareUrls(text);

  const pattern = new RegExp(
    `(?:${sorted.map((m) => `@${escapeRegExp(m.displayName.trim())}`).join("|")})(?![\\p{L}\\p{N}_])`,
    "giu",
  );
  const byLower = new Map(sorted.map((m) => [m.displayName.trim().toLowerCase(), m]));
  const result: Array<RichNode> = [];
  let lastIndex = 0;
  let match = pattern.exec(text);
  while (match !== null) {
    const start = match.index;
    const prev = start > 0 ? (text[start - 1] ?? "") : "";
    const candidate = byLower.get(match[0].slice(1).toLowerCase());
    if (candidate !== undefined && (prev === "" || /[\s([{"',;:!?]/.test(prev))) {
      if (start > lastIndex) {
        result.push(...splitBareUrls(text.slice(lastIndex, start)));
      }
      result.push({
        kind: "mention",
        label: `@${candidate.displayName.trim()}`,
        mri: candidate.mri,
        itemId: null,
      });
      lastIndex = start + match[0].length;
    }
    match = pattern.exec(text);
  }
  if (lastIndex < text.length) {
    result.push(...splitBareUrls(text.slice(lastIndex)));
  }
  return result;
}

interface BuilderFrame {
  readonly tag: string;
  readonly kind:
    | "root"
    | "paragraph"
    | "heading"
    | "bold"
    | "italic"
    | "strike"
    | "underline"
    | "link"
    | "blockquote"
    | "list"
    | "listItem"
    | "code"
    | "codeBlock"
    | "mention"
    | "table"
    | "tableRow"
    | "tableCell"
    | "transparent";
  readonly children: Array<RichNode>;
  readonly listItems?: Array<ReadonlyArray<RichNode>>;
  readonly tableRows?: Array<{
    readonly header: boolean;
    readonly cells: Array<ReadonlyArray<RichNode>>;
  }>;
  readonly tableCells?: Array<ReadonlyArray<RichNode>>;
  readonly isHeaderCell?: boolean;
  readonly ordered?: boolean;
  readonly href?: string | null;
  readonly level?: 1 | 2 | 3;
  readonly language?: string | null;
  readonly itemId?: string | null;
  readonly mri?: string | null;
  textBuffer: string;
}

function extractCodeLanguage(attribs: Record<string, string>): string | null {
  const cls = attribs.class ?? "";
  const match = /(?:language-|lang-)([a-z0-9#+-]+)/i.exec(cls);
  return match?.[1]?.toLowerCase() ?? null;
}

function splitMarkdownFencedCode(nodes: ReadonlyArray<RichNode>): ReadonlyArray<RichNode> {
  const result: Array<RichNode> = [];
  for (const node of nodes) {
    if (
      node.kind === "paragraph" &&
      node.children.length === 1 &&
      node.children[0]?.kind === "text"
    ) {
      const text = node.children[0].text;
      if (text.includes("```")) {
        const parts = text.split(/```([a-z0-9#+-]*)\n?([\s\S]*?)```/gi);
        if (parts.length >= 4) {
          for (let i = 0; i < parts.length; i += 3) {
            const before = parts[i]?.trim();
            if (before && before.length > 0) {
              result.push({ kind: "paragraph", children: [{ kind: "text", text: before }] });
            }
            const lang = parts[i + 1]?.trim() || null;
            const code = parts[i + 2];
            if (code !== undefined) {
              result.push({ kind: "codeBlock", code: code.replace(/\n$/, ""), language: lang });
            }
          }
          continue;
        }
      }
    }
    result.push(node);
  }
  return result;
}

function isEmptyWhitespaceNode(node: RichNode): boolean {
  return node.kind === "text" && node.text.trim().length === 0;
}

function trimChildren(nodes: ReadonlyArray<RichNode>): ReadonlyArray<RichNode> {
  let start = 0;
  let end = nodes.length;
  while (start < end && isEmptyWhitespaceNode(nodes[start]!)) start += 1;
  while (end > start && isEmptyWhitespaceNode(nodes[end - 1]!)) end -= 1;
  return nodes.slice(start, end);
}

/**
 * Parses incoming Teams HTML into a strictly allowlisted AST via `htmlparser2`.
 * Strips scripts, iframes, SVGs, event handlers, unsafe URLs, and Skype reply blockquotes.
 */
export function parseRichMessageHtml(
  html: string,
  options?: {
    readonly mentions?: ReadonlyArray<MessageMention> | undefined;
    readonly stripReplyQuote?: boolean | undefined;
  },
): ReadonlyArray<RichNode> {
  if (html.trim().length === 0) return [];
  const mentions = options?.mentions ?? [];
  const stripReplyQuote = options?.stripReplyQuote ?? true;

  const root: BuilderFrame = { tag: "root", kind: "root", children: [], textBuffer: "" };
  const stack: Array<BuilderFrame> = [root];
  let dropDepth = 0;
  let dropReplyQuoteDepth = 0;

  const current = (): BuilderFrame => stack[stack.length - 1]!;
  const insideCode = (): boolean =>
    stack.some((frame) => frame.kind === "code" || frame.kind === "codeBlock");
  const insideLink = (): boolean => stack.some((frame) => frame.kind === "link");
  const insideMention = (): boolean => stack.some((frame) => frame.kind === "mention");

  const parser = new HtmlParser.Parser(
    {
      onopentag(rawName, attribs) {
        const tag = rawName.toLowerCase();
        if (dropDepth > 0) {
          if (DROP_SUBTREE_TAGS.has(tag)) dropDepth += 1;
          return;
        }
        if (dropReplyQuoteDepth > 0) {
          if (tag === "blockquote") dropReplyQuoteDepth += 1;
          return;
        }
        if (DROP_SUBTREE_TAGS.has(tag)) {
          dropDepth = 1;
          return;
        }
        if (
          stripReplyQuote &&
          tag === "blockquote" &&
          (attribs.itemtype === "http://schema.skype.com/Reply" ||
            (typeof attribs.itemid === "string" && attribs.itemid.length > 0))
        ) {
          dropReplyQuoteDepth = 1;
          return;
        }

        const parent = current();
        if (tag === "br") {
          if (insideCode()) {
            parent.textBuffer += "\n";
          } else {
            parent.children.push({ kind: "lineBreak" });
          }
          return;
        }
        if (tag === "hr") {
          parent.children.push({ kind: "horizontalRule" });
          return;
        }
        if (tag === "img") {
          const safeSrc = sanitizeImageUrl(attribs.src);
          if (safeSrc !== null) {
            parent.children.push({
              kind: "image",
              src: safeSrc,
              alt: (attribs.alt ?? "").trim(),
            });
          }
          return;
        }

        if (
          (tag === "span" && attribs.itemtype === "http://schema.skype.com/Mention") ||
          tag === "at"
        ) {
          const itemId = (attribs.itemid ?? attribs.id ?? "").trim() || null;
          const idx = itemId !== null ? Number(itemId) : Number.NaN;
          const matchedMention =
            Number.isInteger(idx) && idx >= 0 && idx < mentions.length ? mentions[idx] : undefined;
          stack.push({
            tag,
            kind: "mention",
            children: [],
            itemId,
            mri: matchedMention?.mri ?? null,
            textBuffer: "",
          });
          return;
        }

        if (tag === "pre") {
          stack.push({
            tag,
            kind: "codeBlock",
            children: [],
            language: extractCodeLanguage(attribs),
            textBuffer: "",
          });
          return;
        }
        if (tag === "code") {
          if (parent.kind === "codeBlock") {
            const lang = extractCodeLanguage(attribs);
            stack.push({
              tag,
              kind: "transparent",
              children: [],
              language: lang,
              textBuffer: "",
            });
            return;
          }
          stack.push({ tag, kind: "code", children: [], textBuffer: "" });
          return;
        }
        if (tag === "strong" || tag === "b") {
          stack.push({ tag, kind: "bold", children: [], textBuffer: "" });
          return;
        }
        if (tag === "em" || tag === "i") {
          stack.push({ tag, kind: "italic", children: [], textBuffer: "" });
          return;
        }
        if (tag === "s" || tag === "del" || tag === "strike") {
          stack.push({ tag, kind: "strike", children: [], textBuffer: "" });
          return;
        }
        if (tag === "u") {
          stack.push({ tag, kind: "underline", children: [], textBuffer: "" });
          return;
        }
        if (tag === "a") {
          const href = sanitizeExternalUrl(attribs.href);
          stack.push({
            tag,
            kind: href !== null ? "link" : "transparent",
            children: [],
            href,
            textBuffer: "",
          });
          return;
        }
        if (tag === "blockquote") {
          stack.push({ tag, kind: "blockquote", children: [], textBuffer: "" });
          return;
        }
        if (tag === "ul" || tag === "ol") {
          stack.push({
            tag,
            kind: "list",
            ordered: tag === "ol",
            children: [],
            listItems: [],
            textBuffer: "",
          });
          return;
        }
        if (tag === "li") {
          stack.push({ tag, kind: "listItem", children: [], textBuffer: "" });
          return;
        }
        if (
          tag === "h1" ||
          tag === "h2" ||
          tag === "h3" ||
          tag === "h4" ||
          tag === "h5" ||
          tag === "h6"
        ) {
          let level: 1 | 2 | 3 = 3;
          if (tag === "h1") level = 1;
          else if (tag === "h2") level = 2;
          stack.push({ tag, kind: "heading", level, children: [], textBuffer: "" });
          return;
        }
        if (tag === "p" || tag === "div") {
          stack.push({ tag, kind: "paragraph", children: [], textBuffer: "" });
          return;
        }
        if (tag === "table") {
          stack.push({ tag, kind: "table", children: [], tableRows: [], textBuffer: "" });
          return;
        }
        if (tag === "tr") {
          stack.push({
            tag,
            kind: "tableRow",
            children: [],
            tableCells: [],
            isHeaderCell: false,
            textBuffer: "",
          });
          return;
        }
        if (tag === "th" || tag === "td") {
          stack.push({
            tag,
            kind: "tableCell",
            children: [],
            isHeaderCell: tag === "th",
            textBuffer: "",
          });
          return;
        }

        stack.push({ tag, kind: "transparent", children: [], textBuffer: "" });
      },

      ontext(rawText) {
        if (dropDepth > 0 || dropReplyQuoteDepth > 0) return;
        const frame = current();
        if (insideCode()) {
          const codeFrame = [...stack]
            .reverse()
            .find((entry) => entry.kind === "code" || entry.kind === "codeBlock");
          if (codeFrame) {
            codeFrame.textBuffer += rawText;
          }
          return;
        }
        if (insideMention()) {
          const mentionFrame = [...stack].reverse().find((entry) => entry.kind === "mention");
          if (mentionFrame) {
            mentionFrame.textBuffer += rawText;
          }
          return;
        }

        const normalized = rawText.replace(/\u00a0/g, " ");
        if (normalized.length === 0) return;

        if (insideLink()) {
          frame.children.push({ kind: "text", text: normalized });
          return;
        }
        frame.children.push(...linkifyMentionsInText(normalized, mentions));
      },

      onclosetag(rawName) {
        const tag = rawName.toLowerCase();
        if (dropDepth > 0) {
          if (DROP_SUBTREE_TAGS.has(tag)) dropDepth -= 1;
          return;
        }
        if (dropReplyQuoteDepth > 0) {
          if (tag === "blockquote") dropReplyQuoteDepth -= 1;
          return;
        }
        if (tag === "br" || tag === "hr" || tag === "img") return;
        if (stack.length <= 1) return;

        const popped = stack.pop()!;
        const parent = current();

        switch (popped.kind) {
          case "transparent": {
            if (parent.kind === "codeBlock" && popped.language && !parent.language) {
              stack[stack.length - 1] = { ...parent, language: popped.language };
            }
            parent.children.push(...popped.children);
            break;
          }
          case "code": {
            if (popped.textBuffer.length > 0) {
              parent.children.push({ kind: "code", text: popped.textBuffer });
            }
            break;
          }
          case "codeBlock": {
            const code = popped.textBuffer.replace(/^\n/, "").replace(/\n$/, "");
            if (code.length > 0) {
              parent.children.push({
                kind: "codeBlock",
                code,
                language: popped.language ?? null,
              });
            }
            break;
          }
          case "mention": {
            const rawLabel = popped.textBuffer.trim();
            if (rawLabel.length > 0) {
              const label = rawLabel.startsWith("@") ? rawLabel : `@${rawLabel}`;
              parent.children.push({
                kind: "mention",
                label,
                mri: popped.mri ?? null,
                itemId: popped.itemId ?? null,
              });
            }
            break;
          }
          case "bold": {
            if (popped.children.length > 0) {
              parent.children.push({ kind: "bold", children: popped.children });
            }
            break;
          }
          case "italic": {
            if (popped.children.length > 0) {
              parent.children.push({ kind: "italic", children: popped.children });
            }
            break;
          }
          case "strike": {
            if (popped.children.length > 0) {
              parent.children.push({ kind: "strike", children: popped.children });
            }
            break;
          }
          case "underline": {
            if (popped.children.length > 0) {
              parent.children.push({ kind: "underline", children: popped.children });
            }
            break;
          }
          case "link": {
            if (popped.href && popped.children.length > 0) {
              parent.children.push({
                kind: "link",
                href: popped.href,
                children: popped.children,
              });
            } else {
              parent.children.push(...popped.children);
            }
            break;
          }
          case "heading": {
            const cleaned = trimChildren(popped.children);
            if (cleaned.length > 0) {
              parent.children.push({
                kind: "heading",
                level: popped.level ?? 3,
                children: cleaned,
              });
            }
            break;
          }
          case "blockquote": {
            const cleaned = trimChildren(popped.children);
            if (cleaned.length > 0) {
              parent.children.push({ kind: "blockquote", children: cleaned });
            }
            break;
          }
          case "listItem": {
            const cleaned = trimChildren(popped.children);
            if (parent.kind === "list" && parent.listItems) {
              if (cleaned.length > 0) parent.listItems.push(cleaned);
            } else if (cleaned.length > 0) {
              parent.children.push({ kind: "paragraph", children: cleaned });
            }
            break;
          }
          case "list": {
            if (popped.listItems && popped.listItems.length > 0) {
              parent.children.push({
                kind: "list",
                ordered: popped.ordered ?? false,
                items: popped.listItems,
              });
            }
            break;
          }
          case "tableCell": {
            const cleaned = trimChildren(popped.children);
            if (parent.kind === "tableRow" && parent.tableCells) {
              parent.tableCells.push(cleaned);
              if (popped.isHeaderCell) {
                stack[stack.length - 1] = { ...parent, isHeaderCell: true };
              }
            } else if (cleaned.length > 0) {
              parent.children.push(...cleaned);
            }
            break;
          }
          case "tableRow": {
            if (
              parent.kind === "table" &&
              parent.tableRows &&
              popped.tableCells &&
              popped.tableCells.length > 0
            ) {
              parent.tableRows.push({
                header: popped.isHeaderCell ?? false,
                cells: popped.tableCells,
              });
            }
            break;
          }
          case "table": {
            if (popped.tableRows && popped.tableRows.length > 0) {
              parent.children.push({ kind: "table", rows: popped.tableRows });
            }
            break;
          }
          case "paragraph": {
            const cleaned = trimChildren(popped.children);
            if (cleaned.length > 0) {
              if (
                cleaned.length === 1 &&
                (cleaned[0]?.kind === "paragraph" ||
                  cleaned[0]?.kind === "list" ||
                  cleaned[0]?.kind === "codeBlock" ||
                  cleaned[0]?.kind === "blockquote" ||
                  cleaned[0]?.kind === "table" ||
                  cleaned[0]?.kind === "heading")
              ) {
                parent.children.push(cleaned[0]);
              } else {
                parent.children.push({ kind: "paragraph", children: cleaned });
              }
            }
            break;
          }
          case "root":
            break;
        }
      },
    },
    { decodeEntities: true },
  );

  parser.write(html);
  parser.end();

  return splitMarkdownFencedCode(trimChildren(root.children));
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asArray(value: unknown): ReadonlyArray<unknown> {
  return Array.isArray(value) ? value : [];
}

function mapCardColor(
  raw: string,
): "default" | "accent" | "good" | "warning" | "attention" | "subtle" {
  const lower = raw.trim().toLowerCase();
  if (lower === "accent") return "accent";
  if (lower === "good" || lower === "success") return "good";
  if (lower === "warning") return "warning";
  if (lower === "attention" || lower === "danger" || lower === "destructive") return "attention";
  if (lower === "light" || lower === "dark") return "subtle";
  return "default";
}

function mapToneFromHexOrName(raw: string): AdaptiveCardTone {
  const lower = raw.trim().toLowerCase();
  if (
    lower === "good" ||
    lower === "success" ||
    lower.includes("22a06b") ||
    lower.includes("2da44e") ||
    lower.includes("16a34a")
  ) {
    return "good";
  }
  if (
    lower === "warning" ||
    lower.includes("d97706") ||
    lower.includes("f2a93b") ||
    lower.includes("eab308")
  ) {
    return "warning";
  }
  if (
    lower === "attention" ||
    lower === "danger" ||
    lower.includes("dc2626") ||
    lower.includes("cf222e") ||
    lower.includes("e8806f")
  ) {
    return "attention";
  }
  if (
    lower === "accent" ||
    lower.includes("4e5fd4") ||
    lower.includes("5e6ad2") ||
    lower.includes("0052cc")
  ) {
    return "accent";
  }
  return "default";
}

function mapTextSize(raw: string): "small" | "default" | "medium" | "large" {
  const lower = raw.trim().toLowerCase();
  if (lower === "small") return "small";
  if (lower === "medium") return "medium";
  if (lower === "large" || lower === "extralarge") return "large";
  return "default";
}

function mapTextWeight(raw: string): "default" | "bolder" | "lighter" {
  const lower = raw.trim().toLowerCase();
  if (lower === "bolder") return "bolder";
  if (lower === "lighter") return "lighter";
  return "default";
}

function collectAdaptiveElements(
  elements: ReadonlyArray<unknown>,
  blocks: Array<AdaptiveCardBlock>,
  actions: Array<AdaptiveCardAction>,
  depth = 0,
): void {
  if (depth > 8) return;
  for (const item of elements) {
    const el = asRecord(item);
    const type = asString(el.type).trim();
    if (type === "TextBlock") {
      const text = htmlToPlainText(asString(el.text)).trim();
      if (text.length > 0) {
        blocks.push({
          _tag: "Text",
          text,
          weight: mapTextWeight(asString(el.weight)),
          size: mapTextSize(asString(el.size)),
          color: mapCardColor(asString(el.color)),
          isSubtle: Boolean(el.isSubtle),
        });
      }
      continue;
    }
    if (type === "RichTextBlock") {
      const parts = asArray(el.inlines)
        .map((inline) => {
          if (typeof inline === "string") return inline;
          return asString(asRecord(inline).text);
        })
        .join("")
        .trim();
      if (parts.length > 0) {
        blocks.push({
          _tag: "Text",
          text: parts,
          weight: "default",
          size: "default",
          color: "default",
          isSubtle: false,
        });
      }
      continue;
    }
    if (type === "FactSet") {
      const facts: Array<AdaptiveCardFact> = [];
      for (const rawFact of asArray(el.facts)) {
        const fact = asRecord(rawFact);
        const title = htmlToPlainText(asString(fact.title)).trim();
        const value = htmlToPlainText(asString(fact.value)).trim();
        if (title.length > 0 || value.length > 0) {
          facts.push({ title, value });
        }
      }
      if (facts.length > 0) {
        blocks.push({ _tag: "Facts", items: facts });
      }
      continue;
    }
    if (type === "Image") {
      const url = sanitizeImageUrl(asString(el.url));
      if (url !== null) {
        blocks.push({ _tag: "Image", url, alt: asString(el.altText).trim() });
      }
      continue;
    }
    if (type === "CodeBlock") {
      const code = asString(el.codeSnippet);
      if (code.trim().length > 0) {
        blocks.push({
          _tag: "Code",
          code,
          language: asString(el.language).trim() || null,
        });
      }
      continue;
    }
    if (type === "Container" || type === "Column") {
      collectAdaptiveElements(asArray(el.items), blocks, actions, depth + 1);
      continue;
    }
    if (type === "ColumnSet") {
      for (const col of asArray(el.columns)) {
        collectAdaptiveElements(asArray(asRecord(col).items), blocks, actions, depth + 1);
      }
      continue;
    }
    if (type === "ActionSet") {
      collectAdaptiveActions(asArray(el.actions), actions);
    }
  }
}

function collectAdaptiveActions(
  rawActions: ReadonlyArray<unknown>,
  actions: Array<AdaptiveCardAction>,
): void {
  for (const raw of rawActions) {
    const act = asRecord(raw);
    const type = asString(act.type);
    if (type !== "Action.OpenUrl" && type !== "openUrl" && type !== "OpenUri") continue;
    let rawUrl = asString(act.url || act.value);
    if (rawUrl.length === 0 && Array.isArray(act.targets)) {
      rawUrl = asString(asRecord(act.targets[0]).uri);
    }
    const url = sanitizeExternalUrl(rawUrl);
    const title = asString(act.title || act.name).trim();
    if (url === null || title.length === 0) continue;
    const rawStyle = asString(act.style).toLowerCase();
    let style: AdaptiveCardAction["style"] = "default";
    if (rawStyle === "positive") style = "positive";
    else if (rawStyle === "destructive") style = "destructive";
    actions.push({ title, url, style });
  }
}

/** Returns true when a parsed URL's hostname matches `domain` or a subdomain of it. */
export function urlMatchesHost(rawUrl: string, domain: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    const target = domain.toLowerCase();
    return host === target || host.endsWith(`.${target}`);
  } catch {
    return false;
  }
}

function inferProvider(
  title: string | null,
  actions: ReadonlyArray<AdaptiveCardAction>,
): string | null {
  for (const action of actions) {
    if (urlMatchesHost(action.url, "github.com")) return "GitHub";
    if (urlMatchesHost(action.url, "linear.app")) return "Linear";
    if (urlMatchesHost(action.url, "atlassian.net")) return "Jira";
    if (urlMatchesHost(action.url, "buildkite.com")) return "Buildkite";
    if (urlMatchesHost(action.url, "sentry.io")) return "Sentry";
    if (urlMatchesHost(action.url, "datadoghq.com")) return "Datadog";
  }
  const lowerTitle = (title ?? "").toLowerCase();
  if (lowerTitle.includes("github")) return "GitHub";
  if (lowerTitle.includes("linear")) return "Linear";
  if (lowerTitle.includes("jira")) return "Jira";
  return null;
}

function parseSingleCard(raw: unknown, index: number): MessageCard | null {
  let obj: Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      obj = asRecord(JSON.parse(raw));
    } catch {
      return null;
    }
  } else {
    obj = asRecord(raw);
  }

  let content = obj;
  if (typeof obj.content === "string") {
    try {
      content = asRecord(JSON.parse(obj.content));
    } catch {
      content = obj;
    }
  } else if (typeof obj.content === "object" && obj.content !== null) {
    content = asRecord(obj.content);
  }

  const contentType = asString(obj.contentType).toLowerCase();
  const cardType = asString(content.type);
  const blocks: Array<AdaptiveCardBlock> = [];
  const actions: Array<AdaptiveCardAction> = [];

  if (cardType === "AdaptiveCard" || contentType.includes("card.adaptive")) {
    collectAdaptiveElements(asArray(content.body), blocks, actions);
    collectAdaptiveActions(asArray(content.actions), actions);
    let title: string | null = null;
    let subtitle: string | null = null;
    let remainingBlocks = blocks;
    const first = blocks[0];
    if (
      first &&
      first._tag === "Text" &&
      (first.weight === "bolder" || first.size === "medium" || first.size === "large")
    ) {
      title = first.text;
      remainingBlocks = blocks.slice(1);
      const second = remainingBlocks[0];
      if (second && second._tag === "Text" && second.isSubtle) {
        subtitle = second.text;
        remainingBlocks = remainingBlocks.slice(1);
      }
    }
    const accentBlock = blocks.find(
      (b) =>
        b._tag === "Text" &&
        (b.color === "good" ||
          b.color === "warning" ||
          b.color === "attention" ||
          b.color === "accent"),
    );
    const accent: AdaptiveCardTone =
      accentBlock && accentBlock._tag === "Text" && accentBlock.color !== "subtle"
        ? accentBlock.color
        : "default";

    if (title === null && remainingBlocks.length === 0 && actions.length === 0) return null;
    return {
      id: asString(obj.id) || `card-${index}`,
      provider: inferProvider(title, actions),
      title,
      subtitle,
      summary: asString(content.fallbackText || obj.summary).trim() || null,
      accent,
      blocks: remainingBlocks,
      actions,
    };
  }

  const isConnectorOrHero =
    contentType.includes("card.hero") ||
    contentType.includes("card.thumbnail") ||
    contentType.includes("card.o365connector") ||
    contentType.includes("card.connector") ||
    asString(content["@type"]) === "MessageCard" ||
    Boolean(content.title || content.sections || content.buttons);

  if (!isConnectorOrHero) return null;

  const title = htmlToPlainText(asString(content.title || content.summary)).trim() || null;
  const subtitle = htmlToPlainText(asString(content.subtitle)).trim() || null;
  const bodyText = htmlToPlainText(asString(content.text)).trim();
  if (bodyText.length > 0) {
    blocks.push({
      _tag: "Text",
      text: bodyText,
      weight: "default",
      size: "default",
      color: "default",
      isSubtle: false,
    });
  }
  for (const rawSection of asArray(content.sections)) {
    const sec = asRecord(rawSection);
    const activityTitle = htmlToPlainText(asString(sec.activityTitle)).trim();
    const activitySubtitle = htmlToPlainText(asString(sec.activitySubtitle)).trim();
    const secText = htmlToPlainText(asString(sec.text)).trim();
    if (activityTitle.length > 0) {
      blocks.push({
        _tag: "Text",
        text: activityTitle,
        weight: "bolder",
        size: "default",
        color: "default",
        isSubtle: false,
      });
    }
    if (activitySubtitle.length > 0) {
      blocks.push({
        _tag: "Text",
        text: activitySubtitle,
        weight: "default",
        size: "small",
        color: "subtle",
        isSubtle: true,
      });
    }
    if (secText.length > 0) {
      blocks.push({
        _tag: "Text",
        text: secText,
        weight: "default",
        size: "default",
        color: "default",
        isSubtle: false,
      });
    }
    const facts: Array<AdaptiveCardFact> = [];
    for (const rawFact of asArray(sec.facts)) {
      const f = asRecord(rawFact);
      const name = htmlToPlainText(asString(f.name || f.title)).trim();
      const value = htmlToPlainText(asString(f.value)).trim();
      if (name.length > 0 || value.length > 0) {
        facts.push({ title: name, value });
      }
    }
    if (facts.length > 0) {
      blocks.push({ _tag: "Facts", items: facts });
    }
  }

  collectAdaptiveActions(
    [...asArray(content.buttons), ...asArray(content.potentialAction)],
    actions,
  );

  if (title === null && blocks.length === 0 && actions.length === 0) return null;
  return {
    id: asString(obj.id) || `card-${index}`,
    provider: inferProvider(title, actions),
    title,
    subtitle,
    summary: asString(content.summary).trim() || null,
    accent: mapToneFromHexOrName(asString(content.themeColor)),
    blocks,
    actions,
  };
}

/** Parses Teams bot Adaptive Cards, Hero Cards, and O365 Connector Cards from message metadata. */
export function parseMessageCards(
  rawCards: unknown,
  rawAttachments?: unknown,
): ReadonlyArray<MessageCard> {
  const candidates: Array<unknown> = [];
  const collect = (source: unknown) => {
    if (typeof source === "string" && source.trim().startsWith("[")) {
      try {
        const parsed = JSON.parse(source) as unknown;
        if (Array.isArray(parsed)) candidates.push(...parsed);
      } catch {
        return;
      }
    } else if (Array.isArray(source)) {
      candidates.push(...source);
    }
  };
  collect(rawCards);
  collect(rawAttachments);

  const cards: Array<MessageCard> = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const parsed = parseSingleCard(candidates[i], i);
    if (parsed !== null) cards.push(parsed);
  }
  return cards;
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const GITHUB_RESERVED_OWNERS = new Set([
  "about",
  "apps",
  "codespaces",
  "collections",
  "customer-stories",
  "enterprise",
  "events",
  "explore",
  "features",
  "issues",
  "login",
  "marketplace",
  "new",
  "notifications",
  "organizations",
  "orgs",
  "pricing",
  "pulls",
  "readme",
  "search",
  "security",
  "settings",
  "signup",
  "site",
  "sponsors",
  "team",
  "topics",
]);

/**
 * Extracts a concise provider/resource label for bare URLs (GitHub PRs/issues, Linear, Jira,
 * Figma, Notion, SharePoint, Google Docs, Loom) using parsed URL hostnames.
 */
export function describeSmartLink(rawUrl: string): SmartLinkInfo | null {
  const safe = sanitizeExternalUrl(rawUrl);
  if (safe === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname
    .split("/")
    .filter((s) => s.length > 0)
    .map(safeDecodeSegment);

  if (
    (host === "github.com" || host === "www.github.com") &&
    segments.length >= 2 &&
    !GITHUB_RESERVED_OWNERS.has(segments[0]!.toLowerCase())
  ) {
    const owner = segments[0]!;
    const repo = segments[1]!;
    const kind = segments[2];
    const id = segments[3];
    if (kind === "pull" && id && /^\d+$/.test(id)) {
      return { provider: "GitHub", label: `${owner}/${repo} #${id}`, detail: "PR", host };
    }
    if (kind === "issues" && id && /^\d+$/.test(id)) {
      return { provider: "GitHub", label: `${owner}/${repo} #${id}`, detail: "Issue", host };
    }
    if (kind === "commit" && id && /^[0-9a-f]{7,40}$/i.test(id)) {
      return {
        provider: "GitHub",
        label: `${owner}/${repo}@${id.slice(0, 7)}`,
        detail: "Commit",
        host,
      };
    }
    if (kind === "actions") {
      return { provider: "GitHub", label: `${owner}/${repo}`, detail: "Actions", host };
    }
    if (kind === "releases") {
      return { provider: "GitHub", label: `${owner}/${repo}`, detail: "Releases", host };
    }
    return { provider: "GitHub", label: `${owner}/${repo}`, detail: null, host };
  }

  if (urlMatchesHost(safe, "linear.app")) {
    const issueIdx = segments.indexOf("issue");
    const issueKey = issueIdx >= 0 ? segments[issueIdx + 1] : undefined;
    if (issueKey && /^[A-Z][A-Z0-9]+-\d+$/i.test(issueKey)) {
      return { provider: "Linear", label: issueKey.toUpperCase(), detail: "Issue", host };
    }
  }

  if (urlMatchesHost(safe, "atlassian.net")) {
    const browseIdx = segments.indexOf("browse");
    const issueKey = browseIdx >= 0 ? segments[browseIdx + 1] : undefined;
    if (issueKey && /^[A-Z][A-Z0-9]+-\d+$/i.test(issueKey)) {
      return { provider: "Jira", label: issueKey.toUpperCase(), detail: "Issue", host };
    }
  }

  if (urlMatchesHost(safe, "figma.com") && segments.length >= 2) {
    const mode = segments[0];
    if (mode === "file" || mode === "design" || mode === "proto" || mode === "board") {
      const rawTitle = segments[2] ?? "Design file";
      const label = rawTitle.replaceAll("-", " ").trim() || "Design file";
      return { provider: "Figma", label, detail: mode === "board" ? "FigJam" : "Design", host };
    }
  }

  if (urlMatchesHost(safe, "sharepoint.com") && segments.length >= 1) {
    const fileName = segments[segments.length - 1]!;
    if (fileName.includes(".")) {
      return { provider: "SharePoint", label: fileName, detail: null, host };
    }
  }

  if (urlMatchesHost(safe, "docs.google.com") && segments.length >= 1) {
    if (segments[0] === "document") {
      return { provider: "Google Docs", label: "Document", detail: null, host };
    }
    if (segments[0] === "spreadsheets") {
      return { provider: "Google Sheets", label: "Spreadsheet", detail: null, host };
    }
    if (segments[0] === "presentation") {
      return { provider: "Google Slides", label: "Presentation", detail: null, host };
    }
  }

  if (urlMatchesHost(safe, "loom.com") && segments[0] === "share") {
    return { provider: "Loom", label: "Video recording", detail: null, host };
  }

  if (urlMatchesHost(safe, "notion.so") && segments.length >= 1) {
    const slug = segments[segments.length - 1]!.replace(/-[0-9a-f]{32}$/i, "")
      .replaceAll("-", " ")
      .trim();
    if (slug.length > 0) {
      return { provider: "Notion", label: slug, detail: null, host };
    }
  }

  return null;
}

function buildMatchingCloseParens(text: string): ReadonlyMap<number, number> {
  const map = new Map<number, number>();
  const stack: Array<number> = [];
  for (let idx = 0; idx < text.length; idx += 1) {
    const ch = text[idx];
    if (ch === "(") {
      stack.push(idx);
    } else if (ch === ")" && stack.length > 0) {
      map.set(stack.pop()!, idx);
    }
  }
  return map;
}

/**
 * Single-pass linear parser for inline CommonMark syntax inside Adaptive Card TextBlocks
 * (`**bold**`, `*italic*`, `` `code` ``, `[label](https://...)`).
 */
export function parseInlineCardMarkdown(text: string): ReadonlyArray<CardInlineNode> {
  if (text.length === 0) return [];
  const nodes: Array<CardInlineNode> = [];
  const len = text.length;
  let i = 0;
  let plainStart = 0;
  let nextBacktick = -2;
  let nextDoubleStar = -2;
  let nextSingleStar = -2;
  let nextOpenBracket = -2;
  let nextCloseBracket = -2;
  let matchingCloseParens: ReadonlyMap<number, number> | null = null;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      nodes.push({ kind: "text", text: text.slice(plainStart, end) });
    }
  };

  while (i < len) {
    if (text[i] === "`") {
      if (nextBacktick !== -1 && nextBacktick <= i) {
        nextBacktick = text.indexOf("`", i + 1);
      }
      if (nextBacktick > i + 1) {
        flushPlain(i);
        nodes.push({ kind: "code", text: text.slice(i + 1, nextBacktick) });
        i = nextBacktick + 1;
        plainStart = i;
        continue;
      }
    }

    if (
      text[i] === "*" &&
      text[i + 1] === "*" &&
      i + 2 < len &&
      text[i + 2] !== " " &&
      text[i + 2] !== "\t"
    ) {
      if (nextDoubleStar !== -1 && nextDoubleStar <= i + 1) {
        nextDoubleStar = text.indexOf("**", i + 2);
      }
      if (
        nextDoubleStar > i + 2 &&
        text[nextDoubleStar - 1] !== " " &&
        text[nextDoubleStar - 1] !== "\t"
      ) {
        flushPlain(i);
        nodes.push({ kind: "bold", text: text.slice(i + 2, nextDoubleStar) });
        i = nextDoubleStar + 2;
        plainStart = i;
        continue;
      }
    }

    if (
      text[i] === "*" &&
      text[i + 1] !== "*" &&
      i + 1 < len &&
      text[i + 1] !== " " &&
      text[i + 1] !== "\t"
    ) {
      if (nextSingleStar !== -1 && nextSingleStar <= i) {
        nextSingleStar = text.indexOf("*", i + 1);
      }
      if (
        nextSingleStar > i + 1 &&
        text[nextSingleStar - 1] !== " " &&
        text[nextSingleStar - 1] !== "\t"
      ) {
        flushPlain(i);
        nodes.push({ kind: "italic", text: text.slice(i + 1, nextSingleStar) });
        i = nextSingleStar + 1;
        plainStart = i;
        continue;
      }
    }

    if (text[i] === "[") {
      if (nextCloseBracket !== -1 && nextCloseBracket <= i) {
        nextCloseBracket = text.indexOf("]", i + 1);
      }
      if (nextOpenBracket !== -1 && nextOpenBracket <= i) {
        nextOpenBracket = text.indexOf("[", i + 1);
      }
      const hasInnerOpenBracket = nextOpenBracket !== -1 && nextOpenBracket < nextCloseBracket;
      if (!hasInnerOpenBracket && nextCloseBracket > i + 1 && text[nextCloseBracket + 1] === "(") {
        if (matchingCloseParens === null) {
          matchingCloseParens = buildMatchingCloseParens(text);
        }
        const openParen = nextCloseBracket + 1;
        const closeParen = matchingCloseParens.get(openParen);
        if (closeParen !== undefined && closeParen > openParen + 1) {
          const label = text.slice(i + 1, nextCloseBracket);
          const rawUrl = text.slice(openParen + 1, closeParen);
          const safeHref = sanitizeExternalUrl(rawUrl);
          flushPlain(i);
          if (safeHref !== null) {
            nodes.push({ kind: "link", label, href: safeHref });
          } else {
            nodes.push({ kind: "text", text: label });
          }
          i = closeParen + 1;
          plainStart = i;
          continue;
        }
      }
    }

    i += 1;
  }

  flushPlain(len);
  return nodes;
}
