import { LegendList } from "@legendapp/list/react";
import {
  BellOffIcon,
  BookmarkIcon,
  ClockIcon,
  SearchIcon,
  SquarePenIcon,
  StarIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";

import type { BookmarkedMessage, Conversation, PresenceInfo } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";

import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar, SpaceAvatar } from "./SenderAvatar.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, MARKER_ICON, SMALL_ICON } from "./ui/icons.tsx";
import { WindowLead } from "./ui/window-lead.tsx";

export type ChatKindFilter = "all" | "dm" | "group" | "meeting";
export type SavedTab = "chats" | "messages";

export interface SelectedConversation {
  readonly tenantId: string;
  readonly conversationId: string;
}

interface TypingUser {
  readonly userMri: string;
  readonly displayName: string;
}

interface ConversationListProps {
  readonly heading: string;
  readonly emptyText: string;
  readonly conversations: ReadonlyArray<Conversation>;
  readonly bookmarkedMessages?: ReadonlyArray<BookmarkedMessage>;
  readonly draftConversationIds: ReadonlySet<string>;
  readonly selected: SelectedConversation | null;
  readonly presenceByMri: Readonly<Record<string, PresenceInfo>>;
  readonly typingByConversation?: Readonly<Record<string, ReadonlyArray<TypingUser>>>;
  readonly sidebarCollapsed: boolean;
  readonly showKindFilter: boolean;
  readonly kindFilter: ChatKindFilter;
  readonly showSavedTabs?: boolean;
  readonly savedTab?: SavedTab;
  readonly onSavedTabChange?: (tab: SavedTab) => void;
  readonly onRemoveBookmark?: (conversationId: string, messageId: string) => void;
  readonly searchActive: boolean;
  readonly searchQuery: string;
  readonly onToggleSidebar: () => void;
  readonly onKindFilterChange: (kind: ChatKindFilter) => void;
  readonly onSearchActiveChange: (active: boolean) => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSelect: (conversationId: string, jumpMessageId?: string) => void;
  readonly onPrefetchConversation?: (tenantId: string, conversationId: string) => void;
  readonly onNewChat: () => void;
}

const PREFETCH_DEBOUNCE_MS = 80;

const KIND_TABS: ReadonlyArray<{ readonly id: ChatKindFilter; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "dm", label: "Direct" },
  { id: "group", label: "Groups" },
  { id: "meeting", label: "Meetings" },
];

function previewFor(item: Conversation): string {
  if (item.lastMessageText.length === 0) return "No messages yet";
  if (item.kind === "dm" || item.lastMessageFrom === null) return item.lastMessageText;
  const firstName = item.lastMessageFrom.split(" ")[0] ?? item.lastMessageFrom;
  return `${firstName}: ${item.lastMessageText}`;
}

function typingPreviewFor(typers: ReadonlyArray<TypingUser>): string | null {
  if (typers.length === 0) return null;
  if (typers.length === 1) {
    const firstName =
      typers[0]?.displayName.trim().split(/\s+/)[0] || typers[0]?.displayName || "Someone";
    return `${firstName} is typing…`;
  }
  return `${typers.length} people are typing…`;
}

function ConversationRow({
  item,
  selected,
  hasDraft,
  presence,
  typers,
  nowMillis,
  onSelect,
  onPrefetch,
}: {
  readonly item: Conversation;
  readonly selected: boolean;
  readonly hasDraft: boolean;
  readonly presence: PresenceInfo | undefined;
  readonly typers: ReadonlyArray<TypingUser>;
  readonly nowMillis: number;
  readonly onSelect: (conversationId: string) => void;
  readonly onPrefetch: (tenantId: string, conversationId: string) => void;
}) {
  const unread = item.isUnread || item.unreadCount > 0;
  const snoozed = item.snoozedUntil !== null && Date.parse(item.snoozedUntil) > nowMillis;
  const timestamp = item.lastMessageAt ? formatCompactTimestamp(item.lastMessageAt, nowMillis) : "";
  const title = item.teamName ? `${item.teamName} / ${item.title}` : item.title;
  const typingPreview = typingPreviewFor(typers);
  let previewClass = unread ? "text-fg-read" : "text-muted";
  if (typingPreview !== null) {
    previewClass = "italic text-secondary";
  }

  return (
    <div className="h-row-slot pb-0.5">
      <button
        type="button"
        data-conversation-row
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(item.id)}
        onPointerEnter={() => onPrefetch(item.tenantId, item.id)}
        onFocus={() => onPrefetch(item.tenantId, item.id)}
        className={`flex h-row w-full items-center gap-3 rounded-row px-3 text-left focus-inset transition-colors duration-120 ease-(--ease-out-quick) ${
          selected ? "bg-open" : "hover:bg-faint"
        }`}
      >
        {item.kind === "dm" ? (
          <SenderAvatar
            label={item.title}
            seed={item.otherMri ?? item.id}
            size={32}
            availability={presence?.availability}
            surface={selected ? "open" : "ground"}
          />
        ) : (
          <SpaceAvatar kind={item.kind} size={32} />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-5 items-center gap-1.5">
            <span
              className={`min-w-0 flex-1 truncate text-ui ${
                unread ? "font-semibold text-fg" : "text-fg-read"
              }`}
            >
              {title}
            </span>
            {hasDraft ? (
              <SquarePenIcon
                {...MARKER_ICON}
                aria-label="Draft"
                data-draft-marker={item.id}
                className="shrink-0 text-secondary"
              />
            ) : null}
            {item.favorite ? (
              <StarIcon
                {...MARKER_ICON}
                aria-label="Favorite"
                className="shrink-0 fill-amber text-amber"
              />
            ) : null}
            {item.muted ? (
              <BellOffIcon {...MARKER_ICON} aria-label="Muted" className="shrink-0 text-muted" />
            ) : null}
            {item.saved ? (
              <BookmarkIcon {...MARKER_ICON} aria-label="Saved" className="shrink-0 text-muted" />
            ) : null}
            {snoozed ? (
              <ClockIcon {...MARKER_ICON} aria-label="Snoozed" className="shrink-0 text-muted" />
            ) : null}
            <span
              className={`shrink-0 pl-0.5 text-meta tabular ${unread ? "text-fg-read" : "text-muted"}`}
            >
              {timestamp}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <p className={`min-w-0 flex-1 truncate text-label ${previewClass}`}>
              {typingPreview ?? previewFor(item)}
            </p>
            {item.unreadCount > 1 ? (
              <span
                aria-label={`${item.unreadCount} unread`}
                className="shrink-0 text-meta font-semibold text-fg tabular"
              >
                {item.unreadCount}
              </span>
            ) : null}
          </div>
        </div>
      </button>
    </div>
  );
}

export function ConversationList({
  heading,
  emptyText,
  conversations,
  bookmarkedMessages = [],
  draftConversationIds,
  selected,
  presenceByMri,
  typingByConversation = {},
  sidebarCollapsed,
  showKindFilter,
  kindFilter,
  showSavedTabs = false,
  savedTab = "chats",
  onSavedTabChange,
  onRemoveBookmark,
  searchActive,
  searchQuery,
  onToggleSidebar,
  onKindFilterChange,
  onSearchActiveChange,
  onSearchQueryChange,
  onSelect,
  onPrefetchConversation,
  onNewChat,
}: ConversationListProps) {
  const nowMillis = useNowMillis();
  const listData = useMemo(() => [...conversations], [conversations]);
  const prefetchTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
    },
    [],
  );

  const schedulePrefetch = useCallback(
    (tenantId: string, conversationId: string) => {
      if (onPrefetchConversation === undefined) return;
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        onPrefetchConversation(tenantId, conversationId);
      }, PREFETCH_DEBOUNCE_MS);
    },
    [onPrefetchConversation],
  );

  const showBookmarksList = showSavedTabs && savedTab === "messages" && !searchActive;

  const closeSearch = () => {
    onSearchQueryChange("");
    onSearchActiveChange(false);
  };

  let listContent: React.ReactNode;
  if (showBookmarksList && bookmarkedMessages.length === 0) {
    listContent = <p className="px-3 pt-2 text-ui text-secondary">No bookmarked messages yet.</p>;
  } else if (showBookmarksList) {
    listContent = (
      <div className="h-full space-y-1 overflow-y-auto">
        {bookmarkedMessages.map((entry) => {
          const isSelected =
            selected !== null &&
            entry.message.tenantId === selected.tenantId &&
            entry.message.conversationId === selected.conversationId;
          return (
            <div
              key={`${entry.message.tenantId}-${entry.message.conversationId}-${entry.message.id}`}
              className={`group flex items-start gap-2.5 rounded-row px-3 py-2.5 transition-colors duration-120 ease-(--ease-out-quick) ${
                isSelected ? "bg-open" : "hover:bg-faint"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect(entry.message.conversationId, entry.message.id)}
                onPointerEnter={() =>
                  schedulePrefetch(entry.message.tenantId, entry.message.conversationId)
                }
                onFocus={() =>
                  schedulePrefetch(entry.message.tenantId, entry.message.conversationId)
                }
                className="flex min-w-0 flex-1 items-start gap-2.5 rounded-clip text-left focus-inset"
              >
                <SenderAvatar
                  label={entry.message.fromDisplayName}
                  seed={entry.message.fromMri}
                  own={entry.message.isSelf}
                  size={28}
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-ui font-medium text-fg">
                      {entry.message.fromDisplayName}
                    </span>
                    <span className="shrink-0 text-meta text-muted tabular">
                      {formatCompactTimestamp(entry.message.createdAt, nowMillis)}
                    </span>
                  </div>
                  <div className="truncate text-meta text-secondary">{entry.conversationTitle}</div>
                  <p className="mt-0.5 line-clamp-2 text-label text-fg-read">
                    {entry.message.subject
                      ? `${entry.message.subject} · ${entry.message.plainText}`
                      : entry.message.plainText}
                  </p>
                </div>
              </button>
              {onRemoveBookmark ? (
                <IconButton
                  label="Remove bookmark"
                  size="small"
                  onClick={() => onRemoveBookmark(entry.message.conversationId, entry.message.id)}
                  className="shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                >
                  <XIcon {...SMALL_ICON} />
                </IconButton>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  } else if (listData.length === 0) {
    listContent = <p className="px-3 pt-2 text-ui text-secondary">{emptyText}</p>;
  } else {
    listContent = (
      <LegendList
        data={listData}
        keyExtractor={(item) => `${item.tenantId}:${item.id}`}
        estimatedItemSize={58}
        extraData={{
          selected,
          nowMillis,
          presenceByMri,
          draftConversationIds,
          typingByConversation,
        }}
        style={{ height: "100%" }}
        renderItem={({ item }) => (
          <ConversationRow
            item={item}
            selected={
              selected !== null &&
              item.tenantId === selected.tenantId &&
              item.id === selected.conversationId
            }
            hasDraft={draftConversationIds.has(item.id)}
            presence={item.otherMri ? presenceByMri[item.otherMri] : undefined}
            typers={typingByConversation[item.id] ?? []}
            nowMillis={nowMillis}
            onSelect={onSelect}
            onPrefetch={schedulePrefetch}
          />
        )}
      />
    );
  }

  return (
    <section
      aria-label={heading}
      className="flex h-full w-list shrink-0 flex-col border-r border-hairline max-[1100px]:w-list-narrow"
    >
      <header className="flex h-topline shrink-0 items-center gap-0.5 pt-topline-pad pr-3 pl-2 app-drag">
        {sidebarCollapsed ? (
          <div className="pl-2.5">
            <WindowLead onShowSidebar={onToggleSidebar} />
          </div>
        ) : null}

        {searchActive ? (
          <input
            autoFocus
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="Search"
            aria-label="Search chats and messages"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeSearch();
              }
            }}
            className="h-8 min-w-0 flex-1 bg-transparent pl-3 text-title text-fg outline-none select-text app-no-drag [&::-webkit-search-cancel-button]:hidden"
          />
        ) : (
          <h1 className="min-w-0 flex-1 truncate pl-3 text-title text-fg">{heading}</h1>
        )}

        {searchActive ? (
          <IconButton label="Close search" onClick={closeSearch}>
            <XIcon {...ICON} />
          </IconButton>
        ) : (
          <IconButton label="Search" onClick={() => onSearchActiveChange(true)}>
            <SearchIcon {...ICON} />
          </IconButton>
        )}

        <IconButton label="New chat" onClick={onNewChat}>
          <SquarePenIcon {...ICON} />
        </IconButton>
      </header>

      {showKindFilter && !searchActive ? (
        <div
          role="group"
          aria-label="Filter chats"
          className="flex shrink-0 items-center px-2 pt-1 pb-2"
        >
          {KIND_TABS.map((tab) => {
            const active = kindFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => onKindFilterChange(tab.id)}
                className={`flex h-7 shrink-0 items-center rounded-button px-3 text-label focus-inset transition-colors duration-120 ease-(--ease-out-quick) ${
                  active ? "font-semibold text-fg" : "text-secondary hover:text-fg"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {showSavedTabs && !searchActive && onSavedTabChange ? (
        <div
          role="tablist"
          aria-label="Saved items"
          className="flex shrink-0 items-center px-2 pt-1 pb-2"
        >
          {(
            [
              { id: "chats", label: `Chats (${conversations.length})` },
              { id: "messages", label: `Bookmarks (${bookmarkedMessages.length})` },
            ] as const
          ).map((tab) => {
            const active = savedTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSavedTabChange(tab.id)}
                className={`flex h-7 shrink-0 items-center rounded-button px-3 text-label focus-inset transition-colors duration-120 ease-(--ease-out-quick) ${
                  active ? "font-semibold text-fg" : "text-secondary hover:text-fg"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 px-2 pt-1 pb-2">{listContent}</div>
    </section>
  );
}
