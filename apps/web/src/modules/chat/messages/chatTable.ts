import type { ChatTextSpan } from "@airdust/contracts";

type TableCell = ReadonlyArray<ChatTextSpan>;

/** Splits the text of a table into its rows and cells. */
export function splitChatTable(
  spans: ReadonlyArray<ChatTextSpan>,
): ReadonlyArray<ReadonlyArray<TableCell>> {
  const rows: Array<Array<Array<ChatTextSpan>>> = [[[]]];
  for (const span of spans) {
    for (const piece of span.text.split(/([\n\t])/)) {
      if (piece === "\n") rows.push([[]]);
      else if (piece === "\t") rows.at(-1)?.push([]);
      else if (piece.length > 0) {
        const text = piece.replaceAll("\u2028", "\n");
        rows
          .at(-1)
          ?.at(-1)
          ?.push({ ...span, text });
      }
    }
  }
  return rows;
}
