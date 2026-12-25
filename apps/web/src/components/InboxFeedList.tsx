// @effect-diagnostics globalDate:off
import { HoverCardTrigger, type HoverCardController } from "@ui-sdk/react/hover-card";
import { Listbox, ListboxGroup, ListboxGroupLabel, ListboxItem } from "@ui-sdk/react/listbox";
import { Flag, Pencil } from "lucide-react";
import {
  Fragment,
  memo,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type SyntheticEvent,
} from "react";

import { isSameItem } from "../lib/inboxItems.ts";
import { LINE_HEIGHT, ROW_HEIGHT, type RowsInView, useRowsInView } from "../lib/useRowsInView.ts";
import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { chatAppOf } from "./ui/avatar-marks.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";
import { WindowedRows } from "./ui/windowed-rows.tsx";

const LOAD_MORE_DISTANCE = 600;
const LIST_PADDING = 8;
const LIST_GAP = LINE_HEIGHT - ROW_HEIGHT;
const GROUP_LABEL_HEIGHT = 21.25;
const GROUP_MARGIN = 12;

function resolveRowSubtitle(item: InboxItem, rsvp: RsvpStatus | undefined): string {
  if (item.kind === "calendar" && rsvp === "proposed") return `Proposed new time · ${item.title}`;
  if (item.kind === "calendar" && rsvp === "declined") return `Declined · ${item.title}`;
  if (item.kind === "channel") {
    return item.title === item.sender ? item.snippet : `${item.title} · ${item.snippet}`;
  }
  return item.title;
}

function resolveRowCue(item: InboxItem, rsvp: RsvpStatus | undefined): string | undefined {
  if (item.kind === "calendar" && (rsvp === "proposed" || rsvp === "declined")) return undefined;
  return item.cue;
}

function formatMonthLabel(eventStartAt: number | undefined): string | undefined {
  if (eventStartAt === undefined) return undefined;
  return new Date(eventStartAt).toLocaleString("en-US", { month: "short" }).toUpperCase();
}

interface InboxFeedRowProps {
  readonly item: InboxItem;
  readonly index: number;
  readonly rsvp: RsvpStatus | undefined;
  readonly hoverController: HoverCardController<InboxItem>;
}

function isSameRow(prev: InboxFeedRowProps, next: InboxFeedRowProps): boolean {
  return (
    prev.index === next.index &&
    prev.rsvp === next.rsvp &&
    prev.hoverController === next.hoverController &&
    isSameItem(prev.item, next.item)
  );
}

const InboxFeedRow = memo(function InboxFeedRow({
  item,
  index,
  rsvp,
  hoverController,
}: InboxFeedRowProps) {
  const subtitle = resolveRowSubtitle(item, rsvp);
  const cue = resolveRowCue(item, rsvp);
  const calDay =
    item.calendarDayNum !== undefined ? String(item.calendarDayNum) : (item.calendarDay ?? "15");

  return (
    <HoverCardTrigger
      controller={hoverController}
      payload={item}
      render={<div className="w-full" />}
    >
      <ListboxItem
        value={item.id}
        index={index}
        label={item.sender}
        data-inbox-id={item.id}
        className="airdust-row flex h-[52px] w-full cursor-pointer scroll-my-2 items-center gap-2.5 rounded-[8px] px-2.5 text-left outline-none select-none focus-visible:outline-none data-[selected]:bg-surface-selected"
      >
        <AvatarBadge
          kind={item.kind}
          initials={item.initials}
          tint={item.tint}
          avatarUrl={item.avatarUrl}
          presence={item.presence}
          senderEmail={item.senderEmail}
          app={chatAppOf(item.source)}
          calendarDay={calDay}
          calendarMonth={formatMonthLabel(item.eventStartAt)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`truncate text-[13.5px] leading-[18px] ${
                item.unread ? "font-semibold text-ink" : "font-normal text-ink-secondary"
              }`}
            >
              {item.sender}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-ink-muted tabular-nums">
              {item.flagged && (
                <Flag
                  size={10}
                  strokeWidth={2.2}
                  aria-hidden="true"
                  className="fill-flag text-flag"
                />
              )}
              {item.kind === "agent" && (
                <Pencil size={10} strokeWidth={2} aria-hidden="true" className="text-ink-muted" />
              )}
              <span>{item.time}</span>
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span
              className={`truncate text-[12.5px] leading-[17px] ${
                item.unread ? "text-ink-secondary" : "text-ink-muted"
              }`}
            >
              {subtitle}
            </span>
            {cue !== undefined && <OverlapCue label={cue} compact />}
          </div>
        </div>
      </ListboxItem>
    </HoverCardTrigger>
  );
}, isSameRow);

interface InboxGroup {
  readonly name: string;
  readonly items: ReadonlyArray<InboxItem>;
  readonly firstIndex: number;
  /** Where the group starts and ends, in pixels from the top of the list. */
  readonly top: number;
  readonly bottom: number;
}

function groupItems(items: ReadonlyArray<InboxItem>): ReadonlyArray<InboxGroup> {
  let firstIndex = 0;
  let top = LIST_PADDING;
  return [...Map.groupBy(items, (item) => item.group)].map(([name, inGroup]) => {
    const bottom = top + GROUP_LABEL_HEIGHT + inGroup.length * LINE_HEIGHT - LIST_GAP;
    const group = { name, items: inGroup, firstIndex, top, bottom };
    firstIndex += inGroup.length;
    top = bottom + LIST_GAP + GROUP_MARGIN;
    return group;
  });
}

function isGroupNear(group: InboxGroup, inView: RowsInView, kept: ReadonlyArray<number>): boolean {
  const { firstIndex, items } = group;
  const isOnScreen = group.bottom > inView.top && group.top < inView.bottom;
  return (
    isOnScreen || kept.some((index) => index >= firstIndex && index < firstIndex + items.length)
  );
}

/** Leaves room for the groups between two that are rendered, or before the first or after the last. */
function GroupSpace(props: {
  readonly after: InboxGroup | undefined;
  readonly last: InboxGroup | undefined;
}) {
  const { after, last } = props;
  if (last === undefined || last === after) return null;
  const top = after === undefined ? LIST_PADDING : after.bottom + LIST_GAP;
  return <div aria-hidden="true" className="shrink-0" style={{ height: last.bottom - top }} />;
}

function inboxIdAt(event: SyntheticEvent): string | null {
  const row = (event.target as Element).closest<HTMLElement>("[data-inbox-id]");
  return row?.dataset["inboxId"] ?? null;
}

function InboxFeedGroup(props: {
  readonly group: InboxGroup;
  readonly inView: RowsInView;
  readonly kept: ReadonlyArray<number>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly hoverController: HoverCardController<InboxItem>;
}) {
  const { name, items, firstIndex, top } = props.group;
  return (
    <ListboxGroup className={firstIndex === 0 ? "" : "mt-3"}>
      <ListboxGroupLabel
        style={{ height: GROUP_LABEL_HEIGHT }}
        className="px-2.5 pb-1 text-[11.5px] font-medium text-ink-muted select-none"
      >
        {name}
      </ListboxGroupLabel>
      <WindowedRows
        count={items.length}
        top={top + GROUP_LABEL_HEIGHT}
        inView={props.inView}
        kept={props.kept.map((index) => index - firstIndex)}
      >
        {(place) => {
          const item = items[place]!;
          return (
            <InboxFeedRow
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
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  readonly onOpenContextMenu: (item: InboxItem, event: ReactMouseEvent) => void;
}) {
  const { items } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const inView = useRowsInView(listRef);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const groups = useMemo(() => groupItems(items), [items]);
  const options = useMemo(
    () => items.map((item) => ({ value: item.id, label: item.sender })),
    [items],
  );
  const selectedIndex = items.findIndex((item) => item.id === props.selectedId);
  const focusedIndex = items.findIndex((item) => item.id === focusedId);
  const tabStop = Math.max(selectedIndex, 0);
  const kept = [tabStop - 1, tabStop, tabStop + 1, focusedIndex];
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
      onContextMenu={(event) => {
        const id = inboxIdAt(event);
        const item = items.find((entry) => entry.id === id);
        if (item !== undefined) props.onOpenContextMenu(item, event);
      }}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        if (scrollHeight - scrollTop - clientHeight < LOAD_MORE_DISTANCE) props.onReachEnd?.();
      }}
      className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2 outline-none select-none focus-visible:outline-none"
    >
      {near.map((place, order) => (
        <Fragment key={groups[place]!.name}>
          <GroupSpace after={groups[near[order - 1] ?? -1]} last={groups[place - 1]} />
          <InboxFeedGroup
            group={groups[place]!}
            inView={inView}
            kept={kept}
            rsvpById={props.rsvpById}
            hoverController={props.hoverController}
          />
        </Fragment>
      ))}
      <GroupSpace after={groups[near.at(-1) ?? -1]} last={groups.at(-1)} />
    </Listbox>
  );
}
