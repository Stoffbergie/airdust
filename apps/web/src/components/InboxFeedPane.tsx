// @effect-diagnostics globalDate:off
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  type HoverCardController,
} from "@ui-sdk/react/hover-card";
import { Listbox, ListboxGroup, ListboxGroupLabel, ListboxItem } from "@ui-sdk/react/listbox";
import { Flag, Pencil } from "lucide-react";
import { memo, useState, type MouseEvent as ReactMouseEvent } from "react";

import { isSameItem } from "../lib/inboxItems.ts";
import { useHoverPeek } from "../lib/useHoverPeek.ts";
import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { InboxFeedEmpty, type OpenMailFolder } from "./InboxFeedEmpty.tsx";
import { InboxHoverPeekContent } from "./InboxHoverPeekContent.tsx";
import { InboxRowMenu } from "./InboxRowMenu.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { MailFolderFailure } from "./MailFolderFailure.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { chatAppOf } from "./ui/avatar-marks.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

interface InboxFeedPaneProps {
  readonly title?: string | undefined;
  readonly items: ReadonlyArray<InboxItem>;
  readonly folder?: OpenMailFolder | undefined;
  readonly readingFirstTime: boolean;
  readonly selectedId: string | null;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly accountFilterLabel?: string | null | undefined;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  readonly onSettle?: ((id: string) => void) | undefined;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onArchive?: ((id: string) => void) | undefined;
  readonly onDelete?: ((id: string) => void) | undefined;
  readonly onToggleFlag?: ((id: string) => void) | undefined;
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onOpenSnoozeFor?: ((id: string) => void) | undefined;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

const LOAD_MORE_DISTANCE = 600;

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
  readonly rsvp: RsvpStatus | undefined;
  readonly hoverController: HoverCardController<InboxItem>;
}

function isSameRow(prev: InboxFeedRowProps, next: InboxFeedRowProps): boolean {
  return (
    prev.rsvp === next.rsvp &&
    prev.hoverController === next.hoverController &&
    isSameItem(prev.item, next.item)
  );
}

const InboxFeedRow = memo(function InboxFeedRow({
  item,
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

function InboxFeedList(props: {
  readonly items: ReadonlyArray<InboxItem>;
  readonly groupOrder: ReadonlyArray<string>;
  readonly selectedId: string | null;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly hoverController: HoverCardController<InboxItem>;
  readonly onReachEnd?: (() => void) | undefined;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  readonly onOpenContextMenu: (item: InboxItem, event: ReactMouseEvent) => void;
}) {
  return (
    <Listbox
      aria-label="Inbox messages"
      activation="automatic"
      value={props.selectedId}
      onValueChange={(next, { reason }) => {
        if (next !== null) props.onSelectItem(next, { markRead: reason === "item-press" });
      }}
      onContextMenu={(event) => {
        const row = (event.target as Element).closest<HTMLElement>("[data-inbox-id]");
        const item = props.items.find((entry) => entry.id === row?.dataset["inboxId"]);
        if (item !== undefined) props.onOpenContextMenu(item, event);
      }}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        if (scrollHeight - scrollTop - clientHeight < LOAD_MORE_DISTANCE) props.onReachEnd?.();
      }}
      className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2 outline-none select-none focus-visible:outline-none"
    >
      {props.groupOrder.map((group) => {
        const groupItems = props.items.filter((item) => item.group === group);
        if (groupItems.length === 0) return null;
        return (
          <ListboxGroup key={group} className={group === props.groupOrder[0] ? "" : "mt-3"}>
            <ListboxGroupLabel className="px-2.5 pb-1 text-[11.5px] font-medium text-ink-muted select-none">
              {group}
            </ListboxGroupLabel>
            <div className="flex flex-col gap-0.5">
              {groupItems.map((item) => (
                <InboxFeedRow
                  key={item.id}
                  item={item}
                  rsvp={props.rsvpById[item.id]}
                  hoverController={props.hoverController}
                />
              ))}
            </div>
          </ListboxGroup>
        );
      })}
    </Listbox>
  );
}

/** Unified Inbox list column with shared morphing Hover Peek card and right-click triage menu. */
export function InboxFeedPane(props: InboxFeedPaneProps) {
  const { title = "Inbox", items, accountFilterLabel = null } = props;
  const hoverPeek = useHoverPeek(items, props.selectedId);
  const [contextMenu, setContextMenu] = useState<{
    readonly item: InboxItem;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const groupOrder = [...new Set(items.map((item) => item.group))];

  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar
        title={title}
        subtitle={accountFilterLabel}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      {items.length === 0 ? (
        <InboxFeedEmpty
          title={title}
          folder={props.folder}
          readingFirstTime={props.readingFirstTime}
          accountFilterLabel={accountFilterLabel}
          onClearFilter={props.onClearFilter}
        />
      ) : (
        <HoverCard
          controller={hoverPeek.controller}
          disabled={contextMenu !== null}
          delay={220}
          closeDelay={120}
          onOpenChange={hoverPeek.onOpenChange}
          onPayloadChange={hoverPeek.onPayloadChange}
        >
          <InboxFeedList
            items={items}
            groupOrder={groupOrder}
            selectedId={props.selectedId}
            rsvpById={props.rsvpById}
            hoverController={hoverPeek.controller}
            onReachEnd={props.folder?.loadMore}
            onSelectItem={props.onSelectItem}
            onOpenContextMenu={(item, event) => {
              event.preventDefault();
              hoverPeek.controller.close();
              setContextMenu({ item, x: event.clientX, y: event.clientY });
            }}
          />
          <HoverCardContent
            side="right"
            align="start"
            sideOffset={10}
            collisionPadding={12}
            className="airdust-popover-enter z-40 w-[360px] rounded-[13px] border border-hairline-strong bg-[var(--sheet-canvas)] px-4 py-[15px] text-ink shadow-[var(--shadow-popover)] transition-[transform,opacity] duration-150 outline-none"
          >
            {hoverPeek.item !== null && (
              <InboxHoverPeekContent
                peek={hoverPeek.peek}
                fallbackTitle={hoverPeek.item.title}
                fallbackSnippet={hoverPeek.item.snippet}
              />
            )}
          </HoverCardContent>
        </HoverCard>
      )}
      <MailFolderFailure title={title} folder={props.folder} />
      {contextMenu !== null && (
        <InboxRowMenu
          item={contextMenu.item}
          x={contextMenu.x}
          y={contextMenu.y}
          onSettle={props.onSettle}
          onRestoreToInbox={props.onRestoreToInbox}
          onArchive={props.onArchive}
          onDelete={props.onDelete}
          onToggleFlag={props.onToggleFlag}
          onSetUnread={props.onSetUnread}
          onOpenSnoozeFor={props.onOpenSnoozeFor}
          onClose={() => setContextMenu(null)}
        />
      )}
    </section>
  );
}
