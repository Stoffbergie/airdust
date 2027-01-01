import { type MouseEvent as ReactMouseEvent, type ReactNode, useRef, useState } from "react";

import type { ShownCalendars } from "../lib/calendarColors.ts";
import { useEscapeFrom } from "../lib/calls/useEscapeFrom.ts";
import type { InboxLines } from "../lib/look.ts";
import { useRowNotices } from "../lib/rowNotices.ts";
import { type ChatFinderSource, useChatFinder } from "../lib/useChatFinder.ts";
import { useHoverPeek } from "../lib/useHoverPeek.ts";
import { useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { ChatFinderFound } from "./ChatFinderFound.tsx";
import type { OpenMailFolder } from "./InboxFeedEmpty.tsx";
import { InboxHoverCard } from "./InboxHoverCard.tsx";
import { InboxListArea } from "./InboxListArea.tsx";
import { InboxPaneHeader } from "./InboxPaneHeader.tsx";
import { InboxRowMenu } from "./InboxRowMenu.tsx";

interface InboxFeedPaneProps {
  readonly calendars: ShownCalendars;
  readonly revision: number;
  readonly title: string;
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
  /** What the search in the list looks through. A folder has none, and opens the big search. */
  readonly chatFinder?: ChatFinderSource | undefined;
  readonly shortcutsDisabled?: boolean | undefined;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

/** Opens a row that was found, or its chat when the list does not have that row. */
function openFoundRow(
  props: InboxFeedPaneProps,
  found: InboxItem | undefined,
  options: { readonly markRead: boolean },
): void {
  if (found === undefined) return;
  const isListed = props.items.some((item) => item.id === found.id);
  if (isListed || found.channelId === undefined) props.onSelectItem(found.id, options);
  else props.chatFinder?.onOpenChat(found.channelId);
}

/** Takes a click on the found row that is open already, which the list may not have. */
function clickFoundRow(
  props: InboxFeedPaneProps,
  found: ReadonlyArray<InboxItem> | undefined,
  id: string,
): void {
  if (props.items.some((item) => item.id === id)) props.onClickSelected(id);
  else
    openFoundRow(
      props,
      found?.find((item) => item.id === id),
      { markRead: true },
    );
}

/** Walks through the found rows that the list has too. They are drawn last, over that list. */
function useFoundRowKeys(
  props: InboxFeedPaneProps,
  found: ReadonlyArray<InboxItem> | undefined,
): void {
  const listedIds = new Set(props.items.map(({ id }) => id));
  const rows = (found ?? []).filter(({ id }) => listedIds.has(id));
  const move = (step: number) => {
    const next = rows[Math.max(0, rows.findIndex(({ id }) => id === props.selectedId) + step)];
    if (next === undefined) return;
    props.onSelectItem(next.id, { markRead: false });
    const drawn = document.querySelectorAll(`[data-inbox-id="${CSS.escape(next.id)}"]`);
    [...drawn].at(-1)?.scrollIntoView({ block: "nearest" });
  };
  const isOn = found !== undefined && props.shortcutsDisabled !== true;
  useSingleKeyShortcuts(isOn, {
    j: () => move(1),
    k: () => move(-1),
    arrowdown: () => move(1),
    arrowup: () => move(-1),
  });
}

/** The list beside what is open: the chats with their search, or a mail folder. */
export function InboxFeedPane(props: InboxFeedPaneProps) {
  const { title, items, accountFilterLabel = null, chatFinder } = props;
  const { rows, noticeById } = useRowNotices(props.listKey, items);
  const paneRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const finder = useChatFinder(chatFinder, rows);
  useEscapeFrom(paneRef, finder.isOpen ? finder.close : undefined);
  useFoundRowKeys(props, finder.found);
  const selectedId = finder.openedRowId ?? props.selectedId;
  const hoverPeek = useHoverPeek(finder.found ?? items, selectedId, props.revision);
  const [contextMenu, setContextMenu] = useState<{
    readonly item: InboxItem;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const rowProps = {
    selectedId,
    rsvpById: props.rsvpById,
    hoverController: hoverPeek.controller,
    onPointAt: hoverPeek.preloadAround,
    onSettle: props.onSettle,
    onRestoreToInbox: props.onRestoreToInbox,
    onOpenSnoozeFor: props.onOpenSnoozeFor,
    onOpenContextMenu: (item: InboxItem, event: ReactMouseEvent) => {
      event.preventDefault();
      hoverPeek.controller.close();
      setContextMenu({ item, x: event.clientX, y: event.clientY });
    },
  };
  return (
    <section ref={paneRef} className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <InboxPaneHeader
        title={title}
        listKey={props.listKey}
        subtitle={accountFilterLabel}
        finder={finder}
        listRef={listRef}
        onOpenSearch={chatFinder === undefined ? props.onOpenSearch : undefined}
        onOpenCompose={props.onOpenCompose}
        onOpenPointed={() => openFoundRow(props, finder.pointedItem, { markRead: true })}
      />
      <div ref={listRef} className="relative flex min-h-0 flex-1 flex-col bg-[var(--sheet-list)]">
        <InboxHoverCard
          hoverPeek={hoverPeek}
          calendars={props.calendars}
          isOff={contextMenu !== null}
        >
          <div inert={finder.found !== undefined} className="flex min-h-0 flex-1 flex-col">
            <InboxListArea
              {...props}
              title={title}
              rows={rows}
              noticeById={noticeById}
              rowProps={rowProps}
            />
          </div>
          {finder.found !== undefined && chatFinder !== undefined && (
            <ChatFinderFound
              finder={finder}
              rows={finder.found}
              rowProps={rowProps}
              lines={props.lines}
              noticeById={noticeById}
              onClickSelected={(id) => clickFoundRow(props, finder.found, id)}
              onSelectItem={(id, options) =>
                openFoundRow(
                  props,
                  finder.found?.find((item) => item.id === id),
                  options,
                )
              }
              onSearchMessages={chatFinder.onSearchMessages}
            />
          )}
        </InboxHoverCard>
      </div>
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
