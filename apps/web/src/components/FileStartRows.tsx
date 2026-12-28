import { useMemo } from "react";

import { cutText, type FileStart, readTable } from "../lib/fileText.ts";

/** More than fits, so that a screen reader does not go on long after what is seen. */
const MAX_LETTERS = { cell: 120, text: 1_000 };

const SIZES = {
  usual: {
    rows: 6,
    columns: 6,
    lines: 10,
    box: "max-h-[188px]",
    table: "px-4 pt-1 text-[13px] leading-5",
    cell: "h-[33px] py-1.5 pr-5",
    text: "px-4 py-3 text-[12.5px] leading-[19px]",
  },
  small: {
    rows: 4,
    columns: 4,
    lines: 5,
    box: "max-h-[88px]",
    table: "px-2.5 text-[12px] leading-4",
    cell: "h-[25px] py-1 pr-3",
    text: "px-2.5 py-2 text-[11.5px] leading-4",
  },
} as const;

type StartSize = keyof typeof SIZES;

interface StartProps {
  readonly start: FileStart;
  readonly size: StartSize;
}

function StartOfTable({ start, size }: StartProps) {
  const { rows: maxRows, columns: maxColumns, table, cell } = SIZES[size];
  const rows = useMemo(
    () => readTable(start.text, start.isCut).rows.slice(0, maxRows),
    [start, maxRows],
  );
  const widest = Math.max(...rows.map((cells) => cells.length));
  const columnCount = Math.min(maxColumns, widest);
  return (
    <span
      className={`grid tabular-nums ${table}`}
      style={{ gridTemplateColumns: `repeat(${String(columnCount)}, minmax(56px, auto))` }}
    >
      {rows.map((cells, row) =>
        Array.from({ length: columnCount }, (_, column) => (
          <span
            key={`${String(row)} ${String(column)}`}
            className={`truncate border-hairline ${cell} ${row === 0 ? "font-semibold" : "border-t"}`}
          >
            {cutText(cells[column]?.text ?? "", MAX_LETTERS.cell).shown}
          </span>
        )),
      )}
    </span>
  );
}

function StartOfText({ start, size }: StartProps) {
  const lines = cutText(start.text, MAX_LETTERS.text).shown.split("\n", SIZES[size].lines);
  return (
    <span
      className={`block font-mono [overflow-wrap:anywhere] whitespace-pre-wrap ${SIZES[size].text}`}
    >
      {lines.join("\n").trimEnd()}
    </span>
  );
}

/** The first rows of a table or lines of a text. The last ones fade out when there are more. */
export function FileStartRows(props: {
  readonly start: FileStart;
  readonly isTable: boolean;
  readonly size?: StartSize;
}) {
  const { start, isTable, size = "usual" } = props;
  return (
    <span className={`airdust-cut-off block ${SIZES[size].box}`}>
      {isTable ? (
        <StartOfTable start={start} size={size} />
      ) : (
        <StartOfText start={start} size={size} />
      )}
    </span>
  );
}
