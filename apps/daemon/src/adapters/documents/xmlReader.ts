// @effect-diagnostics nodeBuiltinImport:off extendsNativeError:off
import * as NodeTimersPromises from "node:timers/promises";

import { decodeEntities } from "../formats/htmlText.ts";

const TAGS_AT_ONCE = 5000;
const LETTERS_AT_ONCE = 500_000;
const MAX_TAG_LENGTH = 100_000;
/** The most that is kept of a file, and so of one text in it. */
const MAX_TEXT_LENGTH = 2_000_000;
/** The longest name, number or reference that is read from a tag. */
const MAX_ATTRIBUTE_LENGTH = 32_767;
/** The rest of a tag, in which a value between quotes can hold a `>`. */
const TAG_REST = /[^"'>]*(?:(?:"[^"]*"|'[^']*')[^"'>]*)*>/y;
const ATTRIBUTE = /\s(?:[\w.-]+:)?([\w.-]+)=("[^"]*"|'[^']*')/g;
const COMMENT = { start: "<!--", end: "-->" };
const PLAIN_TEXT = { start: "<![CDATA[", end: "]]>" };
const TAG_NAME = /^\/?(?:[\w.-]+:)?([\w.-]+)/;

/** What to do with the tags and texts of a file, in the order they stand in. */
export interface XmlVisitor {
  /** An element without anything in it is opened and closed. */
  readonly onOpen?: (name: string, tag: string) => void;
  readonly onClose?: (name: string) => void;
  /** The text is only worked out when it is asked for. */
  readonly onText?: (read: () => string) => void;
}

function visitTag(tag: string, { onOpen, onClose }: XmlVisitor): void {
  const name = TAG_NAME.exec(tag)?.[1];
  if (name === undefined) return;
  if (!tag.startsWith("/")) onOpen?.(name, tag.slice(0, MAX_TAG_LENGTH));
  if (tag.startsWith("/") || tag.endsWith("/")) onClose?.(name);
}

/** Visits the tag that starts here, and says where the text after it does. Nothing at a cut end. */
function visitAt(xml: string, start: number, visitor: XmlVisitor): number | undefined {
  for (const part of [COMMENT, PLAIN_TEXT]) {
    if (!xml.startsWith(part.start, start)) continue;
    const end = xml.indexOf(part.end, start);
    if (end < 0) return undefined;
    const text = xml.slice(start + part.start.length, Math.min(end, start + MAX_TEXT_LENGTH));
    if (part === PLAIN_TEXT) visitor.onText?.(() => text);
    return end + part.end.length;
  }
  TAG_REST.lastIndex = start + 1;
  const tag = TAG_REST.exec(xml)?.[0];
  if (tag === undefined) return undefined;
  visitTag(tag.slice(0, -1), visitor);
  return start + 1 + tag.length;
}

/**
 * Walks through a file once, whatever is in it, with names without their prefix. Lets the daemon
 * answer other requests on the way, as these files come from anybody and can be large.
 */
export async function walkXml(xml: string, visitor: XmlVisitor): Promise<void> {
  let cursor = 0;
  let pausedAt = 0;
  for (let count = 1; ; count += 1) {
    const start = xml.indexOf("<", cursor);
    if (start < 0) return;
    if (start > cursor) {
      const text = xml.slice(cursor, Math.min(start, cursor + MAX_TEXT_LENGTH));
      visitor.onText?.(() => decodeEntities(text));
    }
    const next = visitAt(xml, start, visitor);
    if (next === undefined) return;
    cursor = next;
    if (count % TAGS_AT_ONCE === 0 || cursor - pausedAt > LETTERS_AT_ONCE) {
      pausedAt = cursor;
      await NodeTimersPromises.setImmediate();
    }
  }
}

/** Reads an attribute of a tag, without the prefix its name can have. */
export function readAttribute(tag: string, name: string): string | undefined {
  for (const [, found, quoted = ""] of tag.matchAll(ATTRIBUTE)) {
    if (found === name) return decodeEntities(quoted.slice(1, -1).slice(0, MAX_ATTRIBUTE_LENGTH));
  }
  return undefined;
}

/** The text of a file is longer than what is read of it. */
class TextIsFull extends Error {}

/** Collects the text of a file, up to a length nobody reads to the end of. */
export class CollectedText {
  private readonly parts: Array<string> = [];
  private length = 0;

  add(part: string): void {
    this.parts.push(part);
    this.length += part.length;
    if (this.length > MAX_TEXT_LENGTH) throw new TextIsFull();
  }

  toString(): string {
    const text = this.parts.join("");
    if (this.length <= MAX_TEXT_LENGTH) return text;
    return `${text.slice(0, MAX_TEXT_LENGTH)}\n(The rest of this file is left out)`;
  }
}

/** Runs what fills a text, and keeps what there is once it is full. */
export async function collectText(fill: (text: CollectedText) => Promise<void>): Promise<string> {
  const text = new CollectedText();
  try {
    await fill(text);
  } catch (error) {
    if (!(error instanceof TextIsFull)) throw error;
  }
  return text.toString();
}
