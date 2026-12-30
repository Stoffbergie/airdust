import { HoverCard, HoverCardContent } from "@ui-sdk/react/hover-card";
import { type ReactNode, useState } from "react";

import type { ShownCalendars } from "../lib/calendarColors.ts";
import type { InboxLines } from "../lib/look.ts";
import { useRowNotices } from "../lib/rowNotices.ts";
import { useHoverPeek } from "../lib/useHoverPeek.ts";
import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { InboxFeedEmpty, type OpenMailFolder } from "./InboxFeedEmpty.tsx";
import { InboxFeedList } from "./InboxFeedList.tsx";
import { InboxHoverPeekContent } from "./InboxHoverPeekContent.tsx";
import { InboxRowMenu } from "./InboxRowMenu.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { MailFolderFailure } from "./MailFolderFailure.tsx";
import { RowNoticeNews } from "./RowNoticeNews.tsx";

interface InboxFeedPaneProps {
  readonly calendars: ShownCalendars;
  readonly revision: number;
  readonly title?: string | undefined;
  readonly lines: InboxLines;
  readonly items: ReadonlyArray<InboxItem>;
  readonly listKey: string;
  readonly folder?: OpenMailFolder | undefined;
  readonly meetingsNow: ReactNode;
  readonly mailClosedNote: ReactNode;
  readonly readingFirstTime: boolean;
  readonly selectedId: string | null;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly accountFilterLabel?: string | null | undefined;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  readonly onClickSelected: (id: string) => void;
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

/** Unified Inbox list column with shared morphing Hover Peek card and right-click triage menu. */
export function InboxFeedPane(props: InboxFeedPaneProps) {
  const { title = "Inbox", items, accountFilterLabel = null } = props;
  const { rows, noticeById } = useRowNotices(props.listKey, items);
  const hoverPeek = useHoverPeek(items, props.selectedId, props.revision);
  const [contextMenu, setContextMenu] = useState<{
    readonly item: InboxItem;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar
        title={title}
        page={props.listKey}
        subtitle={accountFilterLabel}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      <RowNoticeNews noticeById={noticeById} />
      {props.meetingsNow}
      {rows.length === 0 ? (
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
            lines={props.lines}
            items={rows}
            noticeById={noticeById}
            selectedId={props.selectedId}
            rsvpById={props.rsvpById}
            hoverController={hoverPeek.controller}
            onReachEnd={props.folder?.loadMore}
            onPointAt={hoverPeek.preloadAround}
            onSettle={props.onSettle}
            onRestoreToInbox={props.onRestoreToInbox}
            onOpenSnoozeFor={props.onOpenSnoozeFor}
            onSelectItem={props.onSelectItem}
            onClickSelected={props.onClickSelected}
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
            className="airdust-popover-enter airdust-pop z-40 w-[340px] px-[18px] pt-4 pb-[17px] transition-[transform,opacity] duration-[260ms] ease-[cubic-bezier(.22,1,.36,1)] outline-none empty:invisible motion-reduce:transition-none"
          >
            {hoverPeek.item !== null && hoverPeek.peek !== undefined && (
              <div key={hoverPeek.item.id} className="airdust-backdrop-enter">
                <InboxHoverPeekContent
                  item={hoverPeek.item}
                  peek={hoverPeek.peek ?? undefined}
                  calendars={props.calendars}
                />
              </div>
            )}
          </HoverCardContent>
        </HoverCard>
      )}
      <MailFolderFailure title={title} folder={props.folder} />
      {props.mailClosedNote}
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
