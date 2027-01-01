import type { ReactElement } from "react";

import { LINE_HEIGHT, ROW_HEIGHT, type RowsInView } from "./behaviour/useRowsInView.ts";

interface WindowedRowsProps {
  readonly count: number;
  /** The height of one row, for a list with rows of another height than most. */
  readonly rowHeight?: number;
  readonly rowGap?: number;
  /** Where the first row starts, in pixels from the top of the list. */
  readonly top: number;
  readonly inView: RowsInView;
  /** Rows that stay rendered wherever the list is scrolled, like the one with focus. */
  readonly kept: ReadonlyArray<number>;
  /** Renders one row, with a key of its own. */
  readonly children: (index: number) => ReactElement;
}

/** The space between two rows. */
export const ROW_GAP = LINE_HEIGHT - ROW_HEIGHT;

function indexesToRender(props: WindowedRowsProps): ReadonlyArray<number> {
  const { count, rowHeight = ROW_HEIGHT, rowGap = ROW_GAP, top, inView, kept } = props;
  const lineHeight = rowHeight + rowGap;
  const first = Math.max(0, Math.floor((inView.top - top) / lineHeight));
  const last = Math.min(count - 1, Math.floor((inView.bottom - top) / lineHeight));
  const indexes = new Set(kept.filter((index) => index >= 0 && index < count));
  for (let index = first; index <= last; index += 1) indexes.add(index);
  return [...indexes].sort((a, b) => a - b);
}

function RowSpace(props: {
  readonly rows: number;
  readonly rowHeight: number;
  readonly rowGap: number;
}) {
  const { rows, rowHeight, rowGap } = props;
  if (rows <= 0) return null;
  return <div aria-hidden="true" style={{ height: rows * (rowHeight + rowGap) - rowGap }} />;
}

/** Renders the rows of a long list that are near the screen, and leaves room for the others. */
export function WindowedRows(props: WindowedRowsProps) {
  const { rowHeight = ROW_HEIGHT, rowGap = ROW_GAP } = props;
  const size = { rowHeight, rowGap };
  const indexes = indexesToRender(props);
  return (
    <div className="flex shrink-0 flex-col" style={{ gap: rowGap }}>
      {indexes.flatMap((index, place) => {
        const row = props.children(index);
        const skipped = index - (indexes[place - 1] ?? -1) - 1;
        return [<RowSpace key={`above ${row.key}`} rows={skipped} {...size} />, row];
      })}
      <RowSpace rows={props.count - (indexes.at(-1) ?? -1) - 1} {...size} />
    </div>
  );
}
