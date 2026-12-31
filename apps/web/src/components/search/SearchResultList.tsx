import { ChevronRight } from "lucide-react";
import { type RefObject, type UIEvent, useState } from "react";

import type { SearchRow, SearchRowGroup } from "../../lib/search/searchRows.ts";
import { HoverGlide } from "../ui/hover-glide.tsx";
import { type SearchRowContext, SearchRowLine } from "./SearchRowLine.tsx";

/** The element id of a line, for the field to point at the selected one. */
export function toRowId(listId: string, key: string | undefined): string | undefined {
  if (key === undefined) return undefined;
  const safe = encodeURIComponent(key).replaceAll("_", "%5F").replaceAll("%", "_");
  return `${listId}-${safe}`;
}

const HEADING_CLASS = "px-3 pt-2 pb-1.5 text-[12.5px] leading-[18px] font-medium text-ink-muted";
const ROWS_AT_ONCE = 40;
const NEAR_THE_END_PX = 600;

function takeRows(groups: ReadonlyArray<SearchRowGroup>, count: number): Array<SearchRowGroup> {
  let left = count;
  return groups.flatMap((group) => {
    const rows = group.rows.slice(0, left);
    left -= rows.length;
    return rows.length === 0 ? [] : [{ ...group, rows }];
  });
}

/**
 * The part of a long list that is rendered, so that it opens at once. More follows when it is
 * scrolled near its end or the arrow keys get there.
 */
function useRenderedPart(groups: ReadonlyArray<SearchRowGroup>, selectedKey: string | undefined) {
  const [count, setCount] = useState(ROWS_AT_ONCE);
  const selectedIndex = groups
    .flatMap(({ rows }) => rows)
    .findIndex(({ key }) => key === selectedKey);
  const rendered = Math.max(count, selectedIndex + ROWS_AT_ONCE);
  return {
    groups: takeRows(groups, rendered),
    onScroll: ({ currentTarget }: UIEvent<HTMLDivElement>) => {
      const { scrollHeight, scrollTop, clientHeight } = currentTarget;
      if (scrollHeight - scrollTop - clientHeight < NEAR_THE_END_PX)
        setCount(rendered + ROWS_AT_ONCE);
    },
  };
}

/** A heading that opens everything there is under it. */
function MoreLine(props: {
  readonly id: string;
  readonly heading: string;
  readonly count: number;
  readonly isSelected: boolean;
  readonly onSelect: () => void;
  readonly onRun: () => void;
}) {
  const { isSelected } = props;
  return (
    <button
      id={props.id}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={isSelected}
      onMouseMove={isSelected ? undefined : props.onSelect}
      onClick={props.onRun}
      className={`flex w-full cursor-pointer items-center justify-between rounded-[10px] ${HEADING_CLASS}`}
    >
      {props.heading}
      <span className="flex items-center gap-1 text-ink">
        All {props.count} by name
        <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
      </span>
    </button>
  );
}

/** Everything found, under a heading for each kind. */
export function SearchResultList(props: {
  readonly listId: string;
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly groups: ReadonlyArray<SearchRowGroup>;
  readonly context: SearchRowContext;
  readonly selectedKey: string | undefined;
  readonly onSelect: (key: string) => void;
  readonly onRun: (row: SearchRow) => void;
}) {
  const { listId, selectedKey, onSelect, onRun } = props;
  const { groups, onScroll } = useRenderedPart(props.groups, selectedKey);
  return (
    <div
      ref={props.listRef}
      id={listId}
      onScroll={onScroll}
      role="listbox"
      aria-label="Results"
      className="relative isolate max-h-[484px] min-h-0 [scrollbar-width:none] space-y-1.5 overflow-y-auto px-2.5 pb-2.5"
    >
      <HoverGlide follows="active" className="rounded-[10px] bg-soft" />
      {groups.map(({ heading, rows, more }, groupIndex) => (
        <div key={`${heading}-${String(groupIndex)}`} role="group" aria-label={heading}>
          {more === undefined ? (
            <div className={HEADING_CLASS}>{heading}</div>
          ) : (
            <MoreLine
              id={toRowId(listId, more.key) ?? ""}
              heading={heading}
              count={more.count}
              isSelected={more.key === selectedKey}
              onSelect={() => onSelect(more.key)}
              onRun={() => onRun(more)}
            />
          )}
          {rows.map((row) => (
            <SearchRowLine
              key={row.key}
              id={toRowId(listId, row.key) ?? ""}
              row={row}
              context={props.context}
              isSelected={row.key === selectedKey}
              onSelect={() => onSelect(row.key)}
              onRun={() => onRun(row)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
