import { collectText, type CollectedText, readAttribute, walkXml } from "./xmlReader.ts";
import { openZip } from "./zipFile.ts";

/** Codes of fields, second versions of a drawing, where tabs stop and how a text looked before. */
const HIDDEN = new Set(["instrText", "Fallback", "tabs", "rPrChange"]);
const MANY_EMPTY_LINES = /\n{3,}/g;

/** Puts the text of a document in order, with each row of a table on one line. */
class WordWriter {
  private readonly text: CollectedText;
  private hiddenDepth = 0;
  private cellDepth = 0;
  private isInWords = false;
  private isRunHidden = false;
  private cell: Array<string> = [];
  private row: Array<string> = [];

  constructor(text: CollectedText) {
    this.text = text;
  }

  private write(words: string): void {
    if (this.hiddenDepth > 0 || this.isRunHidden) return;
    if (this.cellDepth === 0) this.text.add(words);
    else this.cell.push(words === "\n" || words === "\t" ? " " : words);
  }

  readonly onOpen = (name: string, tag: string): void => {
    if (name === "r") this.isRunHidden = false;
    if (name === "vanish" && this.hiddenDepth === 0)
      this.isRunHidden = !/^(?:0|false|off)$/.test(readAttribute(tag, "val") ?? "");
    if (HIDDEN.has(name)) this.hiddenDepth += 1;
    if (name === "tc") this.cellDepth += 1;
    if (name === "t") this.isInWords = true;
    if (name === "noBreakHyphen") this.write("-");
    if (name === "tab") this.write("\t");
    if (name === "br" || name === "cr") this.write("\n");
  };

  readonly onText = (read: () => string): void => {
    if (this.isInWords) this.write(read());
  };

  readonly onClose = (name: string): void => {
    if (HIDDEN.has(name)) this.hiddenDepth -= 1;
    if (name === "t") this.isInWords = false;
    if (name === "r" || name === "pPr") this.isRunHidden = false;
    if (name === "p") this.write("\n");
    if (name === "tc") this.closeCell();
    if (name === "tr" && this.cellDepth === 0) {
      this.text.add(`${this.row.join("\t")}\n`);
      this.row = [];
    }
  };

  private closeCell(): void {
    this.cellDepth -= 1;
    if (this.cellDepth > 0) {
      this.cell.push(" ");
      return;
    }
    this.row.push(this.cell.join("").trim());
    this.cell = [];
  }
}

/** Reads the text of a Word file and the notes below it, with a tab between the cells of a table. */
export async function readWordText(file: Buffer): Promise<string> {
  const readPart = openZip(file);
  const xml = await readPart("word/document.xml");
  if (xml === undefined) throw new Error("This is not a Word file");
  const text = await collectText(async (collected) => {
    for (const part of [
      xml,
      await readPart("word/footnotes.xml"),
      await readPart("word/endnotes.xml"),
    ]) {
      await walkXml(part ?? "", new WordWriter(collected));
    }
  });
  return text.replace(MANY_EMPTY_LINES, "\n\n").trim();
}
