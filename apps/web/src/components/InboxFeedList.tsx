import type { HoverCardController } from "@ui-sdk/react/hover-card";
import { Listbox, ListboxGroup, ListboxGroupLabel } from "@ui-sdk/react/listbox";
import {
  Fragment,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type SyntheticEvent,
} from "react";

import {
  groupItems,
  INBOX_SIZES,
  type InboxGroup,
  type InboxSizes,
  isGroupNear,
  measureGroupSpace,
  projectScrollTop,
  useHeldRows,
} from "../lib/inboxRows.ts";
import type { InboxLines } from "../lib/look.ts";
import { type RowsInView, useRowsInView } from "../lib/useRowsInView.ts";
import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { InboxFeedLine } from "./InboxFeedLine.tsx";
import { InboxFeedRow } from "./InboxFeedRow.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { WindowedRows } from "./ui/windowed-rows.tsx";

const LOAD_MORE_DISTANCE = 600;
const LEAVE_ACTION_COOLDOWN_MS = 350;
const POINTER_MOVE_THRESHOLD_PX = 4;

interface LastLeaveAction {
  readonly at: number;
  readonly x: number;
  readonly y: number;
}

function isAccidentalRepeatClick(
  event: ReactMouseEvent,
  lastLeave: LastLeaveAction | null,
): boolean {
  if (event.detail === 0) return false;
  if (event.detail > 1) return true;
  if (lastLeave === null) return false;
  if (performance.now() - lastLeave.at >= LEAVE_ACTION_COOLDOWN_MS) return false;
  return (
    Math.hypot(event.clientX - lastLeave.x, event.clientY - lastLeave.y) < POINTER_MOVE_THRESHOLD_PX
  );
}

function handleRowClick(
  event: ReactMouseEvent,
  lastLeaveRef: RefObject<LastLeaveAction | null>,
  handlers: {
    readonly selectedId: string | null;
    readonly onClickSelected: (id: string) => void;
    readonly closeHover: () => void;
    readonly onSettle?: ((id: string) => void) | undefined;
    readonly onRestoreToInbox?: ((id: string) => void) | undefined;
    readonly onOpenSnoozeFor?: ((id: string) => void) | undefined;
  },
): void {
  const id = inboxIdAt(event);
  const button = (event.target as Element).closest<HTMLElement>("[data-line-action]");
  if (id === null) return;
  if (button === null) {
    if (id === handlers.selectedId) handlers.onClickSelected(id);
    return;
  }
  if (isAccidentalRepeatClick(event, lastLeaveRef.current)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  handlers.closeHover();
  const action = button.dataset["lineAction"];
  if (event.detail > 0 && (action === "settle" || action === "restore")) {
    lastLeaveRef.current = { at: performance.now(), x: event.clientX, y: event.clientY };
  }
  if (action === "settle") handlers.onSettle?.(id);
  if (action === "restore") handlers.onRestoreToInbox?.(id);
  if (action === "snooze") handlers.onOpenSnoozeFor?.(id);
}

function usePreserveScrollOnLinesChange(
  listRef: RefObject<HTMLDivElement | null>,
  scrollTopRef: RefObject<number>,
  layout: {
    readonly lines: InboxLines;
    readonly groups: ReadonlyArray<InboxGroup>;
    readonly sizes: InboxSizes;
  },
): void {
  const prevRef = useRef(layout);
  useLayoutEffect(() => {
    const prev = prevRef.current;
    prevRef.current = layout;
    if (prev.lines === layout.lines) return;
    const list = listRef.current;
    if (list === null) return;
    const nextScrollTop = projectScrollTop(scrollTopRef.current, prev, layout);
    list.scrollTop = nextScrollTop;
    scrollTopRef.current = list.scrollTop;
  }, [layout, listRef, scrollTopRef]);
}

/** Leaves room for the groups between two that are rendered, or before the first or after the last. */
function GroupSpace(props: {
  readonly after: InboxGroup | undefined;
  readonly last: InboxGroup | undefined;
  readonly sizes: InboxSizes;
}) {
  const { after, last, sizes } = props;
  if (last === undefined || last === after) return null;
  const height = measureGroupSpace(after, last, sizes);
  return <div aria-hidden="true" className="shrink-0" style={{ height }} />;
}

function inboxIdAt(event: SyntheticEvent): string | null {
  const row = (event.target as Element).closest<HTMLElement>("[data-inbox-id]");
  return row?.dataset["inboxId"] ?? null;
}

function InboxFeedGroup(props: {
  readonly group: InboxGroup;
  readonly lines: InboxLines;
  readonly inView: RowsInView;
  readonly kept: ReadonlyArray<number>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly hoverController: HoverCardController<InboxItem>;
}) {
  const { name, items, firstIndex, top } = props.group;
  const { rowHeight, rowGap, labelHeight, groupMargin } = INBOX_SIZES[props.lines];
  const Row = props.lines === "one" ? InboxFeedLine : InboxFeedRow;
  return (
    <ListboxGroup style={{ marginTop: firstIndex === 0 ? 0 : groupMargin }}>
      <ListboxGroupLabel
        style={{ height: labelHeight }}
        className={`text-[11.5px] font-medium text-ink-muted select-none ${
          props.lines === "one" ? "px-2 pt-2.5 pb-[3px] leading-4" : "px-2.5 pb-1"
        }`}
      >
        {name}
      </ListboxGroupLabel>
      <WindowedRows
        count={items.length}
        rowHeight={rowHeight}
        rowGap={rowGap}
        top={top + labelHeight}
        inView={props.inView}
        kept={props.kept.map((index) => index - firstIndex)}
      >
        {(place) => {
          const item = items[place]!;
          return (
            <Row
              key={item.id}
              item={item}
              index={firstIndex + place}
              rsvp={props.rsvpById[item.id]}
              hoverController={props.hoverController}
            />
          );
        }}
      </WindowedRows>
    </ListboxGroup>
  );
}

/** The Inbox rows under the day they arrived. Only the ones near the screen are rendered. */
export function InboxFeedList(props: {
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedId: string | null;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly hoverController: HoverCardController<InboxItem>;
  readonly onReachEnd?: (() => void) | undefined;
  readonly lines: InboxLines;
  readonly onPointAt: (id: string) => void;
  readonly onSettle?: ((id: string) => void) | undefined;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onOpenSnoozeFor?: ((id: string) => void) | undefined;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  /** A click on the row that is open already. */
  readonly onClickSelected: (id: string) => void;
  readonly onOpenContextMenu: (item: InboxItem, event: ReactMouseEvent) => void;
}) {
  const { items, lines } = props;
  const sizes = INBOX_SIZES[lines];
  const listRef = useRef<HTMLDivElement>(null);
  const scrollTopRef = useRef(0);
  const lastLeaveRef = useRef<LastLeaveAction | null>(null);
  const inView = useRowsInView(listRef);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const groups = useMemo(() => groupItems(items, sizes), [items, sizes]);
  const layout = useMemo(() => ({ lines, groups, sizes }), [lines, groups, sizes]);
  usePreserveScrollOnLinesChange(listRef, scrollTopRef, layout);
  const options = useMemo(
    () => items.map((item) => ({ value: item.id, label: item.sender })),
    [items],
  );
  const selectedIndex = items.findIndex((item) => item.id === props.selectedId);
  const focusedIndex = items.findIndex((item) => item.id === focusedId);
  const tabStop = Math.max(selectedIndex, 0);
  const held = useHeldRows(items, groups, inView, sizes);
  const kept = [tabStop - 1, tabStop, tabStop + 1, focusedIndex, ...held];
  const near = [...groups.keys()].filter((place) => isGroupNear(groups[place]!, inView, kept));

  return (
    <Listbox
      ref={listRef}
      aria-label="Inbox messages"
      activation="automatic"
      items={options}
      value={props.selectedId}
      onValueChange={(next, { reason }) => {
        if (next !== null) props.onSelectItem(next, { markRead: reason === "item-press" });
      }}
      onHighlight={setFocusedId}
      onFocus={(event) => setFocusedId(inboxIdAt(event))}
      onClick={(event) =>
        handleRowClick(event, lastLeaveRef, {
          selectedId: props.selectedId,
          onClickSelected: props.onClickSelected,
          closeHover: props.hoverController.close,
          onSettle: props.onSettle,
          onRestoreToInbox: props.onRestoreToInbox,
          onOpenSnoozeFor: props.onOpenSnoozeFor,
        })
      }
      onContextMenu={(event) => {
        const id = inboxIdAt(event);
        const item = items.find((entry) => entry.id === id);
        if (item !== undefined) props.onOpenContextMenu(item, event);
      }}
      onPointerOver={(event) => {
        const id = inboxIdAt(event);
        if (id !== null) props.onPointAt(id);
      }}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        scrollTopRef.current = scrollTop;
        if (scrollHeight - scrollTop - clientHeight < LOAD_MORE_DISTANCE) props.onReachEnd?.();
      }}
      style={{ gap: sizes.rowGap, paddingTop: sizes.padding }}
      className="relative isolate flex flex-1 flex-col overflow-y-auto px-2 pb-2 outline-none select-none focus-visible:outline-none"
    >
      <HoverGlide
        rows=".airdust-row, .airdust-line"
        className={`bg-surface-hover ${lines === "one" ? "rounded-[7px]" : "rounded-[8px]"}`}
      />
      {near.map((place, order) => (
        <Fragment key={groups[place]!.name}>
          <GroupSpace
            after={groups[near[order - 1] ?? -1]}
            last={groups[place - 1]}
            sizes={sizes}
          />
          <InboxFeedGroup
            group={groups[place]!}
            lines={lines}
            inView={inView}
            kept={kept}
            rsvpById={props.rsvpById}
            hoverController={props.hoverController}
          />
        </Fragment>
      ))}
      <GroupSpace after={groups[near.at(-1) ?? -1]} last={groups.at(-1)} sizes={sizes} />
    </Listbox>
  );
}
