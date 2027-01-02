import { type MouseEvent as ReactMouseEvent, type ReactNode, useRef, useState } from "react";

import { useEscapeFrom } from "../../../ui/behaviour/useEscapeFrom.ts";
import { useRowNotices } from "../../../window/rowNotices.ts";
import { useSingleKeyShortcuts } from "../../../window/useSingleKeyShortcuts.ts";
import type { InboxItem, RsvpStatus } from "../../../workspace/workspaceTypes.ts";
import type { ShownCalendars } from "../../calendar/views/calendarColors.ts";
import { ChatFinderFound } from "../../chat/finder/ChatFinderFound.tsx";
import {
  type ChatFinder,
  type ChatFinderSource,
  useChatFinder,
} from "../../chat/finder/useChatFinder.ts";
import type { InboxLines } from "../../settings/look.ts";
import { InboxPaneHeader } from "../InboxPaneHeader.tsx";
import type { OpenMailFolder } from "./InboxFeedEmpty.tsx";
import { InboxHoverCard } from "./InboxHoverCard.tsx";
import { InboxListArea } from "./InboxListArea.tsx";
import { InboxRowMenu } from "./InboxRowMenu.tsx";
import { useHoverPeek } from "./useHoverPeek.ts";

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
  else props.chatFinder?.onOpenChat(found.channelId, { isForWriting: options.markRead });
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

/** Walks through the found rows, in place of the list below them, and opens each one. */
function useFoundRowKeys(props: InboxFeedPaneProps, finder: ChatFinder): void {
  const { found = [] } = finder;
  const openId = finder.openedRowId ?? props.selectedId;
  const move = (step: number) => {
    const place = Math.max(0, found.findIndex(({ id }) => id === openId) + step);
    if (found[place] === undefined || found[place].id === openId) return;
    finder.pointAt(place);
    openFoundRow(props, found[place], { markRead: false });
  };
  const isOn = finder.found !== undefined && props.shortcutsDisabled !== true;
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
  useFoundRowKeys(props, finder);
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
    onArchive: props.onArchive,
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
