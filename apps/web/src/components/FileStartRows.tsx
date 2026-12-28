import { useMemo } from "react";

import { cutText, type FileStart, readTable } from "../lib/fileText.ts";

const MAX_ROWS = 6;
const MAX_COLUMNS = 6;
const MAX_LINES = 10;
/** More than fits, so that a screen reader does not go on long after what is seen. */
const MAX_LETTERS = { cell: 120, text: 1_000 };

function StartOfTable({ start }: { readonly start: FileStart }) {
  const rows = useMemo(() => readTable(start.text, start.isCut).rows.slice(0, MAX_ROWS), [start]);
  const widest = Math.max(...rows.map((cells) => cells.length));
  const columnCount = Math.min(MAX_COLUMNS, widest);
  return (
    <span
      className="grid px-4 pt-1 text-[13px] leading-5 tabular-nums"
      style={{ gridTemplateColumns: `repeat(${String(columnCount)}, minmax(56px, auto))` }}
    >
      {rows.map((cells, row) =>
        Array.from({ length: columnCount }, (_, column) => (
          <span
            key={`${String(row)} ${String(column)}`}
            className={`h-[33px] truncate border-hairline py-1.5 pr-5 ${row === 0 ? "font-semibold" : "border-t"}`}
          >
            {cells[column]?.text.slice(0, MAX_LETTERS.cell)}
          </span>
        )),
      )}
    </span>
  );
}

function StartOfText({ start }: { readonly start: FileStart }) {
  const lines = cutText(start.text).shown.split("\n", MAX_LINES);
  return (
    <span className="block px-4 py-3 font-mono text-[12.5px] leading-[19px] [overflow-wrap:anywhere] whitespace-pre-wrap">
      {lines.join("\n").slice(0, MAX_LETTERS.text).trimEnd()}
    </span>
  );
}

/** The first rows of a table or lines of a text. The last ones fade out when there are more. */
export function FileStartRows(props: { readonly start: FileStart; readonly isTable: boolean }) {
  const { start, isTable } = props;
  return (
    <span className="airdust-cut-off block max-h-[188px]">
      {isTable ? <StartOfTable start={start} /> : <StartOfText start={start} />}
    </span>
  );
}
