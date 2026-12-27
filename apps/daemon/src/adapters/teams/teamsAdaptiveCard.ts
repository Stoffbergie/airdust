import type { ChatTextSpan } from "@airdust/contracts";

import { parseJsonSafe } from "../../store/queryRows.ts";
import type { ChatBodyBuilder } from "../chatBody.ts";
import { asRecord, asString } from "../jsonValue.ts";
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

const ADAPTIVE_HANDLERS: Readonly<Record<string, ElementHandler>> = {
  TextBlock: (body, el) => {
    const isBold =
      asString(el["weight"]).toLowerCase() === "bolder" ||
      asString(el["style"]).toLowerCase() === "heading";
    appendCardLine(body, asString(el["text"]), isBold ? { bold: true } : {});
  },
  RichTextBlock: (body, el) => {
    const inlines = Array.isArray(el["inlines"]) ? el["inlines"] : [];
    if (inlines.length === 0) return;
    if (!body.isAtLineStart("text")) body.append("text", "\n");
    for (const inline of inlines) appendTextRun(body, inline);
  },
  FactSet: (body, el) => appendCardFactSet(body, asCardRecords(el["facts"])),
  CodeBlock: (body, el) => {
    const snippet = asString(el["codeSnippet"]);
    if (snippet.length > 0) body.append("code", snippet);
  },
  Container: (body, el, depth) => {
    for (const child of asCardRecords(el["items"])) appendAdaptiveElement(body, child, depth + 1);
  },
  ColumnSet: (body, el, depth) => {
    for (const col of asCardRecords(el["columns"])) {
      for (const child of asCardRecords(col["items"])) {
        appendAdaptiveElement(body, child, depth + 1);
      }
    }
  },
  Table: (body, el, depth) => {
    for (const row of asCardRecords(el["rows"])) {
      for (const cell of asCardRecords(row["cells"])) {
        for (const child of asCardRecords(cell["items"])) {
          appendAdaptiveElement(body, child, depth + 1);
        }
      }
    }
  },
  ActionSet: (body, el, depth) =>
    appendAdaptiveActions(body, asCardRecords(el["actions"]), depth + 1),
};

function appendAdaptiveElement(
  body: ChatBodyBuilder,
  element: Record<string, unknown>,
  depth: number,
): void {
  if (depth > MAX_CARD_DEPTH || element["isVisible"] === false) return;
  const type = asString(element["type"]);
  const handler = ADAPTIVE_HANDLERS[type];
  if (handler !== undefined) {
    handler(body, element, depth);
    return;
  }
  if (type.startsWith("Input.")) appendCardLine(body, asString(element["label"]));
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

/** Collects image entries embedded inside an Adaptive Card's body tree. */
export function collectAdaptiveCardImages(
  elements: ReadonlyArray<Record<string, unknown>>,
  out: Array<{ readonly url: string; readonly alt: string }>,
  depth = 0,
): void {
  if (depth > MAX_CARD_DEPTH) return;
  for (const el of elements) {
    const type = asString(el["type"]);
    if (type === "Image") {
      const url = asString(el["url"]).trim();
      if (url.length > 0) out.push({ url, alt: asString(el["altText"]).trim() });
    } else if (type === "Container") {
      collectAdaptiveCardImages(asCardRecords(el["items"]), out, depth + 1);
    } else if (type === "ColumnSet") {
      for (const col of asCardRecords(el["columns"])) {
        collectAdaptiveCardImages(asCardRecords(col["items"]), out, depth + 1);
      }
    }
  }
}
