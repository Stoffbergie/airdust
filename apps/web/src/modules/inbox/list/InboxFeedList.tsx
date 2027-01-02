import type { HoverCardController } from "@ui-sdk/react/hover-card";
import { Listbox } from "@ui-sdk/react/listbox";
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

import { useRowsInView } from "../../../ui/behaviour/useRowsInView.ts";
import { HoverGlide } from "../../../ui/hover-glide.tsx";
import { type RowNotice, useListScroll } from "../../../window/rowNotices.ts";
import type { InboxItem, RsvpStatus } from "../../../workspace/workspaceTypes.ts";
import type { InboxLines } from "../../settings/look.ts";
import { InboxFeedGroup } from "./InboxFeedGroup.tsx";
import {
  groupItems,
  INBOX_SIZES,
  type InboxGroup,
  isGroupNear,
  measureGroupSpace,
  useHeldRows,
} from "./inboxRows.ts";
import { resolveRowName } from "./inboxRowText.ts";
import { useRowButtons } from "./useRowButtons.ts";
import { useRowMotion } from "./useRowMotion.ts";

const LOAD_MORE_DISTANCE = 600;

function handleRowClick(
  event: ReactMouseEvent,
  handlers: {
    readonly selectedId: string | null;
    readonly onClickSelected: (id: string) => void;
    readonly closeHover: () => void;
    readonly onSettle?: ((id: string) => void) | undefined;
    readonly onArchive?: ((id: string) => void) | undefined;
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
  handlers.closeHover();
  const action = button.dataset["lineAction"];
  if (action === "settle") handlers.onSettle?.(id);
  if (action === "archive") handlers.onArchive?.(id);
  if (action === "restore") handlers.onRestoreToInbox?.(id);
  if (action === "snooze") handlers.onOpenSnoozeFor?.(id);
}

/** Leaves room for the groups that are not rendered after another one, or before the first. */
function GroupSpace(props: {
  readonly after: InboxGroup | undefined;
  readonly skipped: ReadonlyArray<InboxGroup>;
  readonly lines: InboxLines;
}) {
  const { after, skipped, lines } = props;
  const [first] = skipped;
  const last = skipped.at(-1);
  if (first === undefined || last === undefined) return null;
  const height = measureGroupSpace(after, [first, last], lines);
  return <div aria-hidden="true" className="shrink-0" style={{ height }} />;
}

function inboxIdAt(event: SyntheticEvent): string | null {
  const row = (event.target as Element).closest<HTMLElement>("[data-inbox-id]");
  return row?.dataset["inboxId"] ?? null;
}

/** Scrolls to a row that the keyboard goes to while something else has the focus. */
function useShownRow(listRef: RefObject<HTMLElement | null>, id: string | undefined): void {
  useLayoutEffect(() => {
    if (id === undefined) return;
    const row = listRef.current?.querySelector(`[data-inbox-id="${CSS.escape(id)}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [listRef, id]);
}

/** What the keyboard can choose, which is not a row that only says what happened to it. */
function useRowOptions(
  items: ReadonlyArray<InboxItem>,
  noticeById: ReadonlyMap<string, RowNotice>,
) {
  return useMemo(
    () =>
      items.map((item) => ({
        value: item.id,
        label: resolveRowName(item),
        disabled: noticeById.has(item.id),
      })),
    [items, noticeById],
  );
}

/** Picks the groups near the screen, with the rows that stay rendered wherever the list is. */
function useGroupsToRender(
  items: ReadonlyArray<InboxItem>,
  groups: ReadonlyArray<InboxGroup>,
  options: {
    readonly inView: ReturnType<typeof useRowsInView>;
    readonly lines: InboxLines;
    /** Where the open row is, and then the other rows that have to be there. */
    readonly places: readonly [number, ...ReadonlyArray<number>];
  },
) {
  const { inView, lines, places } = options;
  const [openPlace, ...otherPlaces] = places;
  const tabStop = Math.max(openPlace, 0);
  const held = useHeldRows(items, groups, inView, lines);
  const kept = [tabStop - 1, tabStop, tabStop + 1, ...otherPlaces, ...held];
  const near = [...groups.keys()].filter((place) => isGroupNear(groups[place]!, inView, kept));
  return { near, kept };
}

/** What the whole list and the rows that a search found have in common. */
export interface InboxRowListProps {
  readonly selectedId: string | null;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly hoverController: HoverCardController<InboxItem>;
  /** The row that Enter opens from the search box. */
  readonly pointedId?: string | undefined;
  readonly onPointAt: (id: string) => void;
  readonly onSettle?: ((id: string) => void) | undefined;
  readonly onArchive?: ((id: string) => void) | undefined;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onOpenSnoozeFor?: ((id: string) => void) | undefined;
  readonly onOpenContextMenu: (item: InboxItem, event: ReactMouseEvent) => void;
}

interface InboxFeedListProps extends InboxRowListProps {
  readonly items: ReadonlyArray<InboxItem>;
  /** The rows that only say what just happened to them. */
  readonly noticeById: ReadonlyMap<string, RowNotice>;
  /** Names the list, for its rows to move only when something changed in it. */
  readonly listKey?: string | undefined;
  /** Whether it has the settled chats below what is new, instead of the rows of a folder. */
  readonly isChats?: boolean;
  readonly onReachEnd?: (() => void) | undefined;
  readonly lines: InboxLines;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  /** A click on the row that is open already. */
  readonly onClickSelected: (id: string) => void;
}

/** The rows of a list under their headings. Only the ones near the screen are rendered. */
export function InboxFeedList(props: InboxFeedListProps) {
  const { items, noticeById, lines, listKey, isChats = false, pointedId } = props;
  const sizes = INBOX_SIZES[lines];
  const listRef = useRef<HTMLDivElement>(null);
  const travelRef = useRef<HTMLDivElement>(null);
  const scrollTopRef = useRef(0);
  const inView = useRowsInView(listRef);
  useListScroll(listRef, listKey);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const groups = useMemo(() => groupItems(items, { lines, isChats }), [items, lines, isChats]);
  const buttons = useRowButtons();
  useRowMotion({ listRef, travelRef, scrollTopRef, buttons }, { listKey, lines, groups });
  const options = useRowOptions(items, noticeById);
  const selectedIndex = items.findIndex((item) => item.id === props.selectedId);
  const focusedIndex = items.findIndex((item) => item.id === focusedId);
  const pointedIndex = items.findIndex((item) => item.id === pointedId);
  useShownRow(listRef, pointedId);
  const { near, kept } = useGroupsToRender(items, groups, {
    inView,
    lines,
    places: [selectedIndex, focusedIndex, pointedIndex],
  });

  return (
    <Listbox
      ref={listRef}
      aria-label="Messages"
      activation="automatic"
      items={options}
      value={props.selectedId}
      onValueChange={(next, { reason }) => {
        if (next !== null) props.onSelectItem(next, { markRead: reason === "item-press" });
      }}
      onHighlight={setFocusedId}
      onFocus={(event) => {
        setFocusedId(inboxIdAt(event));
        buttons.focus(inboxIdAt(event), event.target);
      }}
      onBlur={() => buttons.blur()}
      onClick={(event) =>
        handleRowClick(event, {
          selectedId: props.selectedId,
          onClickSelected: props.onClickSelected,
          closeHover: props.hoverController.close,
          onSettle: props.onSettle,
          onArchive: props.onArchive,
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
        buttons.pointAt(id);
        if (id !== null) props.onPointAt(id);
      }}
      onPointerLeave={() => buttons.pointAt(null)}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        scrollTopRef.current = scrollTop;
        if (scrollHeight - scrollTop - clientHeight < LOAD_MORE_DISTANCE) props.onReachEnd?.();
      }}
      style={{ gap: sizes.rowGap, paddingTop: sizes.padding }}
      className="relative isolate flex flex-1 scroll-pt-9 scroll-pb-2 flex-col overflow-y-auto px-2 pb-2 outline-none select-none [overflow-anchor:none] focus-visible:outline-none"
    >
      <HoverGlide
        rows=".airdust-row, .airdust-line"
        className={`bg-surface-hover ${lines === "one" ? "rounded-[7px]" : "rounded-[8px]"}`}
      />
      {near.map((place, order) => (
        <Fragment key={groups[place]!.name}>
          <GroupSpace
            after={groups[near[order - 1] ?? -1]}
            skipped={groups.slice((near[order - 1] ?? -1) + 1, place)}
            lines={lines}
          />
          <InboxFeedGroup
            group={groups[place]!}
            listPadding={sizes.padding}
            inView={inView}
            kept={kept}
            pointedId={pointedId}
            rsvpById={props.rsvpById}
            noticeById={noticeById}
            hoverController={props.hoverController}
          />
        </Fragment>
      ))}
      <GroupSpace
        after={groups[near.at(-1) ?? -1]}
        skipped={groups.slice((near.at(-1) ?? -1) + 1)}
        lines={lines}
      />
      <div ref={travelRef} inert className="absolute inset-x-2 top-0 z-[2] h-0 overflow-clip" />
    </Listbox>
  );
}
