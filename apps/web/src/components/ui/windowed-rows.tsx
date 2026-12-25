import type { ReactElement } from "react";

import { LINE_HEIGHT, ROW_HEIGHT, type RowsInView } from "../../lib/useRowsInView.ts";

interface WindowedRowsProps {
  readonly count: number;
  /** Where the first row starts, in pixels from the top of the list. */
  readonly top: number;
  readonly inView: RowsInView;
  /** Rows that stay rendered wherever the list is scrolled, like the one with focus. */
  readonly kept: ReadonlyArray<number>;
  /** Renders one row, with a key of its own. */
  readonly children: (index: number) => ReactElement;
}

function indexesToRender({ count, top, inView, kept }: WindowedRowsProps): ReadonlyArray<number> {
  const first = Math.max(0, Math.floor((inView.top - top) / LINE_HEIGHT));
  const last = Math.min(count - 1, Math.floor((inView.bottom - top) / LINE_HEIGHT));
  const indexes = new Set(kept.filter((index) => index >= 0 && index < count));
  for (let index = first; index <= last; index += 1) indexes.add(index);
  return [...indexes].sort((a, b) => a - b);
}

function RowSpace({ rows }: { readonly rows: number }) {
  if (rows <= 0) return null;
  return <div aria-hidden="true" style={{ height: (rows - 1) * LINE_HEIGHT + ROW_HEIGHT }} />;
}

/** Renders the rows of a long list that are near the screen, and leaves room for the others. */
export function WindowedRows(props: WindowedRowsProps) {
  const indexes = indexesToRender(props);
  return (
    <div className="flex shrink-0 flex-col gap-[2px]">
      {indexes.flatMap((index, place) => {
        const row = props.children(index);
        const skipped = index - (indexes[place - 1] ?? -1) - 1;
        return [<RowSpace key={`above ${row.key}`} rows={skipped} />, row];
      })}
      <RowSpace rows={props.count - (indexes.at(-1) ?? -1) - 1} />
    </div>
  );
}
