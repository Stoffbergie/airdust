import type { ChatTextSpan } from "@airdust/contracts";

import { asRecord, asString } from "../../../formats/jsonValue.ts";
import { parseJsonSafe } from "../../../store/queryRows.ts";
import { ChatBodyBuilder } from "../../chat/messages/chatBody.ts";
import { isKeptByTeams, isPublicPicture } from "../files/teamsMedia.ts";
import { appendCardLine, appendCardMarkdown } from "./teamsCardMarkdown.ts";

const MAX_CARD_DEPTH = 40;

export function asCardRecords(value: unknown): ReadonlyArray<Record<string, unknown>> {
  const list = typeof value === "string" ? parseJsonSafe<unknown>(value, []) : value;
  return Array.isArray(list) ? list.map(asRecord) : [];
}

function isSafeCardUrl(url: string): boolean {
  return /^(?:https?|mailto):/i.test(url.trim());
}

export function appendCardLinkLine(body: ChatBodyBuilder, label: string, url: string): void {
  const trimmed = url.trim();
  if (!isSafeCardUrl(trimmed)) return;
  if (!body.isAtLineStart("text")) body.append("text", "\n");
  body.append("text", label.trim() || trimmed, { href: trimmed });
}

export function appendCardFactSet(
  body: ChatBodyBuilder,
  facts: ReadonlyArray<Record<string, unknown>>,
): void {
  for (const fact of facts) {
    const title = asString(fact["title"] ?? fact["name"]).trim();
    const value = asString(fact["value"]).trim();
    if (title.length === 0 && value.length === 0) continue;
    if (!body.isAtLineStart("text")) body.append("text", "\n");
    if (title.length > 0) body.append("text", `${title}: `, { bold: true });
    if (value.length > 0) appendCardMarkdown(body, value);
  }
}

function appendTextRun(body: ChatBodyBuilder, raw: unknown): void {
  if (typeof raw === "string") {
    body.append("text", raw);
    return;
  }
  const run = asRecord(raw);
  const text = typeof run["text"] === "string" ? run["text"] : "";
  if (text.length === 0) return;
  const actionUrl = asString(asRecord(run["selectAction"])["url"]).trim();
  const style: Omit<ChatTextSpan, "text"> = {
    ...(asString(run["weight"]).toLowerCase() === "bolder" ? { bold: true } : {}),
    ...(run["italic"] === true ? { italic: true } : {}),
    ...(run["strikethrough"] === true ? { strike: true } : {}),
    ...(run["underline"] === true ? { underline: true } : {}),
    ...(asString(run["fontType"]).toLowerCase() === "monospace" ? { code: true } : {}),
    ...(isSafeCardUrl(actionUrl) ? { href: actionUrl } : {}),
  };
  body.append("text", text, style);
}

function appendAdaptiveActions(
  body: ChatBodyBuilder,
  actions: ReadonlyArray<Record<string, unknown>>,
  depth: number,
): void {
  for (const action of actions) {
    const type = asString(action["type"]);
    if (type === "Action.OpenUrl") {
      appendCardLinkLine(body, asString(action["title"]), asString(action["url"]));
    } else if (type === "Action.ShowCard") {
      appendAdaptiveCard(body, asRecord(action["card"]), depth + 1);
    }
  }
}

type ElementHandler = (
  body: ChatBodyBuilder,
  element: Record<string, unknown>,
  depth: number,
) => void;

const ADAPTIVE_HANDLERS = new Map<string, ElementHandler>([
  [
    "TextBlock",
    (body, el) => {
      const isBold =
        asString(el["weight"]).toLowerCase() === "bolder" ||
        asString(el["style"]).toLowerCase() === "heading";
      appendCardLine(body, asString(el["text"]), isBold ? { bold: true } : {});
    },
  ],
  [
    "RichTextBlock",
    (body, el) => {
      const inlines = Array.isArray(el["inlines"]) ? el["inlines"] : [];
      if (inlines.length === 0) return;
      if (!body.isAtLineStart("text")) body.append("text", "\n");
      for (const inline of inlines) appendTextRun(body, inline);
    },
  ],
  ["FactSet", (body, el) => appendCardFactSet(body, asCardRecords(el["facts"]))],
  [
    "CodeBlock",
    (body, el) => {
      const snippet = typeof el["codeSnippet"] === "string" ? el["codeSnippet"] : "";
      if (snippet.trim().length === 0) return;
      body.startCode(asString(el["language"]) || undefined);
      if (!body.isAtLineStart("code")) body.append("code", "\n");
      body.append("code", snippet);
    },
  ],
  [
    "Container",
    (body, el, depth) => {
      for (const child of asCardRecords(el["items"])) appendAdaptiveElement(body, child, depth + 1);
    },
  ],
  [
    "ColumnSet",
    (body, el, depth) => {
      for (const col of asCardRecords(el["columns"])) {
        if (col["isVisible"] === false) continue;
        for (const child of asCardRecords(col["items"])) {
          appendAdaptiveElement(body, child, depth + 1);
        }
      }
    },
  ],
  [
    "Table",
    (body, el, depth) => {
      const allRows = asCardRecords(el["rows"]);
      const hasHeader = el["firstRowAsHeader"] !== false && allRows[0]?.["isVisible"] !== false;
      const rows = allRows
        .filter((row) => row["isVisible"] !== false)
        .map((row) =>
          asCardRecords(row["cells"]).map((cell) => {
            const cellBody = new ChatBodyBuilder();
            const items = cell["isVisible"] === false ? [] : asCardRecords(cell["items"]);
            for (const child of items) appendAdaptiveElement(cellBody, child, depth + 1);
            return cellBody.build();
          }),
        );
      const columnCount = asCardRecords(el["columns"]).length;
      if (columnCount > 1 || rows.some((cells) => cells.length > 1)) {
        const [first = [], ...others] = rows;
        const missing = Array.from({ length: Math.max(columnCount - first.length, 0) }, () => []);
        body.appendTable([[...first, ...missing], ...others], hasHeader);
      } else {
        for (const block of rows.flat(2)) body.appendBlock(block);
      }
    },
  ],
  [
    "ActionSet",
    (body, el, depth) => appendAdaptiveActions(body, asCardRecords(el["actions"]), depth + 1),
  ],
]);

function isRenderableImageUrl(url: string): boolean {
  return isKeptByTeams(url) || isPublicPicture(url) || url.startsWith("https://");
}

function hasRenderableImage(element: Record<string, unknown>, type: string): boolean {
  if (type === "Image") return isRenderableImageUrl(asString(element["url"]).trim());
  if (type === "ImageSet") {
    return asCardRecords(element["images"]).some((img) =>
      isRenderableImageUrl(asString(img["url"]).trim()),
    );
  }
  return false;
}

function appendAdaptiveElement(
  body: ChatBodyBuilder,
  element: Record<string, unknown>,
  depth: number,
): void {
  if (depth > MAX_CARD_DEPTH || element["isVisible"] === false) return;
  const type = asString(element["type"]);
  const handler = ADAPTIVE_HANDLERS.get(type);
  if (handler !== undefined) {
    handler(body, element, depth);
    return;
  }
  if (type.startsWith("Input.")) {
    appendCardLine(body, asString(element["label"]));
    return;
  }
  if (hasRenderableImage(element, type)) return;
  const fallback = element["fallback"];
  if (typeof fallback === "object" && fallback !== null && !Array.isArray(fallback)) {
    appendAdaptiveElement(body, asRecord(fallback), depth + 1);
  }
}

/** Appends an Adaptive Card's body elements and actions into a chat body builder. */
export function appendAdaptiveCard(
  body: ChatBodyBuilder,
  card: Record<string, unknown>,
  depth = 0,
): void {
  if (depth > MAX_CARD_DEPTH) return;
  for (const element of asCardRecords(card["body"])) {
    appendAdaptiveElement(body, element, depth + 1);
  }
  appendAdaptiveActions(body, asCardRecords(card["actions"]), depth + 1);
}

interface CardImageRef {
  readonly url: string;
  readonly alt: string;
}

function collectActionCardImages(
  actions: ReadonlyArray<Record<string, unknown>>,
  out: Array<CardImageRef>,
  depth: number,
): void {
  for (const action of actions) {
    if (asString(action["type"]) === "Action.ShowCard") {
      collectAdaptiveCardRootImages(asRecord(action["card"]), out, depth + 1);
    }
  }
}

function collectElementChildren(
  el: Record<string, unknown>,
): ReadonlyArray<Record<string, unknown>> {
  const type = asString(el["type"]);
  if (type === "Container") return asCardRecords(el["items"]);
  if (type === "ImageSet") return asCardRecords(el["images"]);
  if (type === "ColumnSet") {
    return asCardRecords(el["columns"])
      .filter((col) => col["isVisible"] !== false)
      .flatMap((col) => asCardRecords(col["items"]));
  }
  if (type === "Table") {
    return asCardRecords(el["rows"])
      .filter((row) => row["isVisible"] !== false)
      .flatMap((row) => asCardRecords(row["cells"]))
      .filter((cell) => cell["isVisible"] !== false)
      .flatMap((cell) => asCardRecords(cell["items"]));
  }
  return [];
}

function collectFallbackImages(
  el: Record<string, unknown>,
  out: Array<CardImageRef>,
  depth: number,
): void {
  const fallback = el["fallback"];
  if (typeof fallback === "object" && fallback !== null && !Array.isArray(fallback)) {
    collectAdaptiveElementImages([asRecord(fallback)], out, depth + 1);
  }
}

function collectAdaptiveSingleElementImage(
  el: Record<string, unknown>,
  out: Array<CardImageRef>,
  depth: number,
): void {
  if (el["isVisible"] === false) return;
  const type = asString(el["type"]);
  if (type === "Image") {
    const url = asString(el["url"]).trim();
    if (isRenderableImageUrl(url)) {
      out.push({ url, alt: asString(el["altText"]).trim() });
      return;
    }
  } else if (type === "ActionSet") {
    collectActionCardImages(asCardRecords(el["actions"]), out, depth + 1);
    return;
  } else {
    const children = collectElementChildren(el);
    if (children.length > 0) {
      const before = out.length;
      collectAdaptiveElementImages(children, out, depth + 1);
      if (type !== "ImageSet" || out.length > before) return;
    } else if (ADAPTIVE_HANDLERS.has(type) || type.startsWith("Input.")) {
      return;
    }
  }
  collectFallbackImages(el, out, depth);
}

function collectAdaptiveElementImages(
  elements: ReadonlyArray<Record<string, unknown>>,
  out: Array<CardImageRef>,
  depth: number,
): void {
  if (depth > MAX_CARD_DEPTH) return;
  for (const el of elements) collectAdaptiveSingleElementImage(el, out, depth);
}

/** Collects visible image entries embedded inside an Adaptive Card's body and ShowCard actions. */
export function collectAdaptiveCardRootImages(
  card: Record<string, unknown>,
  out: Array<CardImageRef>,
  depth = 0,
): void {
  if (depth > MAX_CARD_DEPTH) return;
  collectAdaptiveElementImages(asCardRecords(card["body"]), out, depth + 1);
  collectActionCardImages(asCardRecords(card["actions"]), out, depth + 1);
}
