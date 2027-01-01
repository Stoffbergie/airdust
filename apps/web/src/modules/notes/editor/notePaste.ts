import type { NoteBlock, NoteBlockKind, NoteSpan } from "@airdust/contracts";
import { boundIndent } from "@airdust/shared/notes/noteText";

import { changeKind, createBlock } from "../noteState.ts";
import { readTagNameFormat } from "./noteDom.ts";
import { readOpenableAddress } from "./noteSpans.ts";
import { isCode, readCode } from "./pastedCode.ts";
import {
  hasDescendantTag,
  parsePastedHtml,
  type PastedElement,
  readInlineStyle,
} from "./pastedHtml.ts";
import { layOutTable } from "./pastedTable.ts";
import { joinSpans } from "./spanEdits.ts";

const DATA_KINDS: ReadonlyMap<string, NoteBlockKind> = new Map([
  ["heading", "heading"],
  ["subheading", "subheading"],
  ["text", "text"],
  ["check", "check"],
  ["bullet", "bullet"],
  ["number", "number"],
  ["quote", "quote"],
  ["code", "code"],
]);
const TAG_KINDS: Readonly<Record<string, NoteBlockKind>> = {
  H1: "heading",
  H2: "heading",
  H3: "subheading",
  H4: "subheading",
  H5: "subheading",
  H6: "subheading",
  BLOCKQUOTE: "quote",
};
const LINE_TAGS = new Set(
  "ADDRESS ARTICLE ASIDE CAPTION DD DIV DL DT FIGCAPTION FIGURE FOOTER HEADER HR MAIN NAV OL P SECTION TD TH TR UL".split(
    " ",
  ),
);
const SKIPPED_TAGS = new Set(
  "BUTTON HEAD IFRAME OBJECT SCRIPT SELECT STYLE SVG TEMPLATE".split(" "),
);

interface PastedStyle {
  readonly format: Partial<NoteSpan>;
  readonly kind: NoteBlockKind;
  readonly indent: number;
  readonly keepBreaks?: boolean | undefined;
}

function readKeepBreaks(
  element: PastedElement,
  inherited: boolean | undefined,
): boolean | undefined {
  const whiteSpace = readInlineStyle(element, "white-space").toLowerCase();
  if (whiteSpace === "pre" || whiteSpace === "pre-wrap" || whiteSpace === "pre-line") return true;
  if (whiteSpace === "normal" || whiteSpace === "nowrap") return false;
  return inherited;
}

function readDecoration(element: PastedElement): string {
  const line = readInlineStyle(element, "text-decoration-line");
  const both = readInlineStyle(element, "text-decoration");
  return `${line} ${both}`.toLowerCase();
}

function readFormat(element: PastedElement): Partial<NoteSpan> {
  const fontWeight = readInlineStyle(element, "font-weight").toLowerCase();
  const fontStyle = readInlineStyle(element, "font-style").toLowerCase();
  const decoration = readDecoration(element);
  const rawHref = element.tag === "A" ? element.attrs.get("href") : undefined;
  const href = rawHref === undefined ? undefined : readOpenableAddress(rawHref);
  return {
    ...readTagNameFormat(element.tag),
    ...(fontWeight === "" ? {} : { bold: fontWeight === "bold" || Number(fontWeight) >= 600 }),
    ...(fontStyle === "italic" ? { italic: true } : {}),
    ...(decoration.includes("underline") ? { underline: true } : {}),
    ...(decoration.includes("line-through") ? { strike: true } : {}),
    ...(href === undefined ? {} : { href }),
  };
}

/** Reads the lines of a page or mail that someone copied from. Pictures are left out. */
class PastedPage {
  readonly blocks: Array<NoteBlock> = [];
  private line: NoteBlock | undefined;

  read(element: PastedElement, style: PastedStyle): void {
    for (const child of element.children) {
      if (child.kind === "text") this.addText(child.text, style);
      else if (!SKIPPED_TAGS.has(child.tag)) {
        if (!this.addCode(child)) this.readElement(child, style);
      }
    }
  }

  private readElement(element: PastedElement, style: PastedStyle): void {
    const { tag } = element;
    const inside: PastedStyle = {
      ...style,
      format: { ...style.format, ...readFormat(element) },
      keepBreaks: readKeepBreaks(element, style.keepBreaks),
    };
    if (tag === "BR") this.breakLine();
    else if (tag === "TABLE" && !hasDescendantTag(element, "TABLE")) this.addTable(element);
    else if (tag === "LI") this.readItem(element, inside);
    else if (tag === "INPUT") this.readTick(element);
    else if (!this.readNoteBlock(element, inside)) {
      if (TAG_KINDS[tag] !== undefined || LINE_TAGS.has(tag)) {
        if (this.hasWords()) this.endLine();
        this.read(element, { ...inside, kind: TAG_KINDS[tag] ?? style.kind });
        if (this.hasWords()) this.endLine();
      } else this.read(element, inside);
    }
  }

  private readNoteBlock(element: PastedElement, style: PastedStyle): boolean {
    const kind = DATA_KINDS.get(element.attrs.get("data-kind") ?? "");
    if (kind === undefined || element.tag === "LI") return false;
    const rawIndent = readInlineStyle(element, "--indent");
    const parsedIndent = rawIndent === "" ? Number.NaN : Number(rawIndent);
    const indent = Number.isFinite(parsedIndent) ? boundIndent(parsedIndent) : style.indent;
    this.endLine();
    this.startLine({ ...style, kind, indent });
    if (kind === "check") {
      const done = element.attrs.get("data-done");
      this.setTick(done !== undefined && done !== "false");
    }
    this.read(element, { ...style, kind, indent });
    this.endLine();
    return true;
  }

  private readItem(element: PastedElement, style: PastedStyle): void {
    let depth = -1;
    for (let list = element.parent; list !== undefined; list = list.parent) {
      if (list.tag === "UL" || list.tag === "OL") depth += 1;
    }
    const done = element.attrs.get("data-done");
    const isTick = done !== undefined;
    const listKind = element.parent?.tag === "OL" ? "number" : "bullet";
    const indent = boundIndent(depth);
    this.endLine();
    this.startLine({ ...style, kind: isTick ? "check" : listKind, indent });
    if (isTick) this.setTick(done === "true");
    this.read(element, { ...style, kind: "text", indent: boundIndent(indent + 1) });
    this.endLine();
  }

  private readTick(element: PastedElement): void {
    if (element.attrs.get("type")?.toLowerCase() === "checkbox" && this.line !== undefined) {
      this.setTick(element.attrs.has("checked"));
    }
  }

  private setTick(isDone: boolean): void {
    if (this.line !== undefined) this.line = { ...changeKind(this.line, "check"), isDone };
  }

  /** Adds code as one line. A piece of one line may be a word in a text, and is read as that. */
  private addCode(element: PastedElement): boolean {
    if (!isCode(element)) return false;
    const text = readCode(element);
    if (element.tag !== "PRE" && !text.includes("\n")) return false;
    this.endLine();
    if (text !== "") this.blocks.push(createBlock("code", [{ text }]));
    return true;
  }

  private addTable(table: PastedElement): void {
    this.endLine();
    const rows = layOutTable(table).map((row) =>
      row.map((cell) => {
        const page = new PastedPage();
        if (cell !== undefined)
          page.read(cell, { format: readFormat(cell), kind: "text", indent: 0 });
        page.endLine();
        return joinSpans(
          page.blocks.flatMap((line, index) => [
            ...(index > 0 ? [{ text: "\n" }] : []),
            ...line.spans,
          ]),
        );
      }),
    );
    if (rows.some((row) => row.length > 0)) this.blocks.push({ ...createBlock("table"), rows });
  }

  private hasWords(): boolean {
    return this.line !== undefined && this.line.spans.length > 0;
  }

  private breakLine(): void {
    if (this.line === undefined) {
      this.blocks.push(createBlock("text"));
      return;
    }
    if (this.line.kind === "text") {
      if (this.hasWords()) this.endLine();
      else {
        this.line = undefined;
        this.blocks.push(createBlock("text"));
      }
    } else if (this.hasWords()) {
      this.line = { ...this.line, spans: joinSpans([...this.line.spans, { text: "\n" }]) };
    }
  }

  private startLine({ kind, indent }: PastedStyle): NoteBlock {
    const line = createBlock(kind);
    this.line = indent > 0 ? { ...line, indent } : line;
    return this.line;
  }

  private addText(raw: string, style: PastedStyle): void {
    const isPreQuote = style.keepBreaks === true && (this.line?.kind ?? style.kind) === "quote";
    let text = isPreQuote
      ? raw.replaceAll(/\r\n?/g, "\n").replaceAll(/[ \t]+/g, " ")
      : raw.replaceAll(/[ \t\r\n]+/g, " ");
    const written = this.line?.spans.map((span) => span.text).join("") ?? "";
    if (!isPreQuote && (written === "" || /[ \t\r\n\f]$/.test(written))) {
      text = text.replace(/^[ \t\r\n\f]+/, "");
    }
    if (text === "") return;
    const line = this.line ?? this.startLine(style);
    this.line = { ...line, spans: joinSpans([...line.spans, { ...style.format, text }]) };
  }

  endLine(): void {
    const { line } = this;
    this.line = undefined;
    if (line === undefined) return;
    const last = line.spans.at(-1);
    const spans =
      last === undefined
        ? []
        : joinSpans([
            ...line.spans.slice(0, -1),
            { ...last, text: last.text.replace(/[ \t\r\n\f]+$/, "") },
          ]);
    if (spans.length > 0 || line.kind !== "text") this.blocks.push({ ...line, spans });
  }
}

/** Turns a copied part of a page into lines of a note. */
export function readPastedPage(html: string): ReadonlyArray<NoteBlock> {
  if (html === "") return [];
  const page = new PastedPage();
  page.read(parsePastedHtml(html), { format: {}, kind: "text", indent: 0 });
  page.endLine();
  const { blocks } = page;
  const isWritten = ({ kind, spans }: NoteBlock) => kind !== "text" || spans.length > 0;
  const first = blocks.findIndex(isWritten);
  return first === -1 ? [] : blocks.slice(first, blocks.findLastIndex(isWritten) + 1);
}
