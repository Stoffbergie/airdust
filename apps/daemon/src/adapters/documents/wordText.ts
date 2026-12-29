import { decodeEntities } from "../mail/htmlText.ts";
import { collectText, type CollectedText, walkXml } from "./xmlReader.ts";
import { openZip } from "./zipFile.ts";

/** Codes of fields, second versions of a drawing and where tabs stop, which nobody sees as text. */
const HIDDEN = new Set(["instrText", "Fallback", "tabs"]);
const MANY_EMPTY_LINES = /\n{3,}/g;

/** Puts the text of a document in order, with each row of a table on one line. */
class WordWriter {
  private readonly text: CollectedText;
  private hiddenDepth = 0;
  private cellDepth = 0;
  private isInWords = false;
  private cell: Array<string> = [];
  private row: Array<string> = [];

  constructor(text: CollectedText) {
    this.text = text;
  }

  private write(words: string): void {
    if (this.hiddenDepth > 0) return;
    if (this.cellDepth === 0) this.text.add(words);
    else this.cell.push(words === "\n" ? " " : words);
  }

  readonly onOpen = (name: string): void => {
    if (HIDDEN.has(name)) this.hiddenDepth += 1;
    if (name === "tc") this.cellDepth += 1;
    if (name === "t") this.isInWords = true;
    if (name === "tab") this.write("\t");
    if (name === "br" || name === "cr") this.write("\n");
  };

  readonly onText = (words: string): void => {
    if (this.isInWords) this.write(decodeEntities(words));
  };

  readonly onClose = (name: string): void => {
    if (HIDDEN.has(name)) this.hiddenDepth -= 1;
    if (name === "t") this.isInWords = false;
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

/** Reads the text of a Word file, with a tab between the cells of a table. */
export async function readWordText(file: Buffer): Promise<string> {
  const xml = await openZip(file)("word/document.xml");
  if (xml === undefined) throw new Error("This is not a Word file");
  const text = await collectText((collected) => walkXml(xml, new WordWriter(collected)));
  return text.replace(MANY_EMPTY_LINES, "\n\n").trim();
}
