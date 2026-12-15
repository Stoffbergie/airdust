import { LegendList } from "@legendapp/list/react";
import type { BookmarkedMessage, Conversation, PresenceInfo } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";
import {
  BookmarkIcon,
  ClockIcon,
  SearchIcon,
  SquarePenIcon,
  StarIcon,
  UsersIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import { useMemo } from "react";

import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, MARKER_ICON, SidebarToggleGlyph } from "./ui/icons.tsx";

export type ChatKindFilter = "all" | "oneOnOne" | "group" | "meeting";
export type SavedTab = "chats" | "messages";

interface TypingUser {
  readonly userMri: string;
  readonly displayName: string;
}

interface ConversationListProps {
  readonly heading: string;
  readonly conversations: ReadonlyArray<Conversation>;
  readonly bookmarkedMessages?: ReadonlyArray<BookmarkedMessage>;
  readonly draftConversationIds: ReadonlySet<string>;
  readonly selectedId: string | null;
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
  readonly onSelect: (conversationId: string) => void;
  readonly onNewChat: () => void;
}

const KIND_CHIPS: ReadonlyArray<{ readonly id: ChatKindFilter; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "oneOnOne", label: "Direct" },
  { id: "group", label: "Groups" },
  { id: "meeting", label: "Meetings" },
];

export function ConversationList({
  heading,
  conversations,
  bookmarkedMessages = [],
  draftConversationIds,
  selectedId,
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
  onNewChat,
}: ConversationListProps) {
  const nowMillis = useNowMillis();
  const listData = useMemo(() => [...conversations], [conversations]);
  const isDesktop = typeof window !== "undefined" && window.teamdustDesktop !== undefined;
  const showBookmarksList = showSavedTabs && savedTab === "messages" && !searchActive;

  let listContent: React.ReactNode;
  if (showBookmarksList && bookmarkedMessages.length === 0) {
    listContent = (
      <div className="flex h-40 flex-col items-center justify-center px-6 text-center">
        <p className="text-ui text-secondary">No bookmarked messages yet.</p>
      </div>
    );
  } else if (showBookmarksList) {
    listContent = (
      <div className="h-full space-y-1 overflow-y-auto">
        {bookmarkedMessages.map((entry) => {
          const selected = entry.message.conversationId === selectedId;
          return (
            <div
              key={`${entry.message.conversationId}-${entry.message.id}`}
              className={`group flex items-start gap-2.5 rounded-row px-3 py-2.5 transition-colors duration-120 ease-(--ease-out-quick) ${
                selected ? "bg-open" : "hover:bg-faint"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect(entry.message.conversationId)}
                className="flex min-w-0 flex-1 items-start gap-2.5 text-left outline-none"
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
                    <span className="truncate text-row font-medium text-fg">
                      {entry.message.fromDisplayName}
                    </span>
                    <span className="tabular shrink-0 text-row-meta text-row-quiet">
                      {formatCompactTimestamp(entry.message.createdAt, nowMillis)}
                    </span>
                  </div>
                  <div className="truncate text-row-meta text-secondary">
                    {entry.conversationTitle}
                  </div>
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
                  size="header"
                  onClick={() => onRemoveBookmark(entry.message.conversationId, entry.message.id)}
                  className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                >
                  <XIcon size={14} strokeWidth={2.2} />
                </IconButton>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  } else if (listData.length === 0) {
    listContent = (
      <div className="flex h-40 flex-col items-center justify-center px-6 text-center">
        <p className="text-ui text-secondary">
          {searchActive ? "No conversations match." : "Nothing here yet."}
        </p>
      </div>
    );
  } else {
    listContent = (
      <LegendList
        data={listData}
        keyExtractor={(item) => item.id}
        estimatedItemSize={54}
        extraData={{
          selectedId,
          nowMillis,
          presenceByMri,
          draftConversationIds,
          typingByConversation,
        }}
        style={{ height: "100%" }}
        renderItem={({ item }) => {
          const selected = item.id === selectedId;
          const unread = item.isUnread || item.unreadCount > 0;
          const hasDraft = draftConversationIds.has(item.id);
          const presence = item.otherMri ? presenceByMri[item.otherMri] : undefined;
          const typers = typingByConversation[item.id] ?? [];
          let typingPreview: string | null = null;
          if (typers.length === 1) {
            const firstName =
              typers[0]?.displayName.trim().split(/\s+/)[0] || typers[0]?.displayName || "Someone";
            typingPreview = `${firstName} is typing…`;
          } else if (typers.length > 1) {
            typingPreview = `${typers.length} people are typing…`;
          }
          const snoozed = item.snoozedUntil !== null && Date.parse(item.snoozedUntil) > nowMillis;
          const timestamp = item.lastMessageAt
            ? formatCompactTimestamp(item.lastMessageAt, nowMillis)
            : "";

          let avatar: React.ReactNode;
          if (item.kind === "meeting") {
            avatar = (
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-soft text-icon">
                <VideoIcon size={14} strokeWidth={2.1} />
              </span>
            );
          } else if (item.kind === "group") {
            avatar = (
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-soft text-icon">
                <UsersIcon size={14} strokeWidth={2.1} />
              </span>
            );
          } else {
            avatar = (
              <SenderAvatar
                label={item.title}
                seed={item.otherMri ?? item.id}
                size={28}
                availability={presence?.availability}
                ringSurface={selected ? "open" : "ground"}
              />
            );
          }

          let previewClass = unread ? "text-icon" : "text-row-quiet";
          if (typingPreview !== null) {
            previewClass = "italic text-secondary";
          }

          return (
            <div className="h-row-slot pb-0.5">
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                onClick={() => onSelect(item.id)}
                className={`flex h-row w-full items-center gap-2.5 rounded-row px-3.5 text-left outline-none transition-colors duration-120 ease-(--ease-out-quick) ${
                  selected ? "bg-open" : "hover:bg-faint"
                }`}
              >
                {avatar}
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex h-5 items-center gap-2">
                    <span
                      className={`min-w-0 flex-1 truncate text-row ${
                        unread ? "font-semibold text-fg" : "text-sender-read"
                      }`}
                    >
                      {item.teamName ? `${item.teamName} / #${item.title}` : item.title}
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
                    {item.saved ? (
                      <BookmarkIcon
                        {...MARKER_ICON}
                        aria-label="Saved"
                        className="shrink-0 text-secondary"
                      />
                    ) : null}
                    {snoozed ? (
                      <ClockIcon
                        {...MARKER_ICON}
                        aria-label="Snoozed"
                        className="shrink-0 text-secondary"
                      />
                    ) : null}
                    <span
                      className={`tabular shrink-0 text-row-meta ${
                        unread ? "text-icon" : "text-row-quiet"
                      }`}
                    >
                      {timestamp}
                    </span>
                  </div>
                  <p className={`truncate text-label ${previewClass}`}>
                    {typingPreview ?? (item.lastMessageText || "No messages yet")}
                  </p>
                </div>
              </button>
            </div>
          );
        }}
      />
    );
  }

  return (
    <section
      aria-label={heading}
      className="flex h-full w-list shrink-0 flex-col border-r border-hairline"
    >
      <header className="app-drag flex h-list-header shrink-0 items-center gap-0.5 px-3.5 pt-3 pb-1">
        {sidebarCollapsed ? (
          <div className="flex shrink-0 items-center gap-3.5">
            {isDesktop ? (
              <span className="h-3 w-window-buttons shrink-0" aria-hidden="true" />
            ) : null}
            <IconButton label="Show sidebar" size="header" onClick={onToggleSidebar}>
              <SidebarToggleGlyph />
            </IconButton>
          </div>
        ) : null}

        {searchActive ? (
          <input
            autoFocus
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="Search"
            aria-label="Search messages and chats"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onSearchQueryChange("");
                onSearchActiveChange(false);
              }
            }}
            className={`app-no-drag h-7 min-w-0 flex-1 select-text bg-transparent text-title text-fg outline-none placeholder:text-secondary [&::-webkit-search-cancel-button]:hidden ${
              sidebarCollapsed ? "pl-2" : "pl-2.5"
            }`}
          />
        ) : (
          <h1
            className={`min-w-0 flex-1 truncate text-title text-fg ${
              sidebarCollapsed ? "pl-2" : "pl-2.5"
            }`}
          >
            {heading}
          </h1>
        )}

        {searchActive ? (
          <IconButton
            label="Close search"
            size="header"
            onClick={() => {
              onSearchQueryChange("");
              onSearchActiveChange(false);
            }}
          >
            <XIcon {...ICON} />
          </IconButton>
        ) : (
          <IconButton label="Search" size="header" onClick={() => onSearchActiveChange(true)}>
            <SearchIcon {...ICON} />
          </IconButton>
        )}

        <IconButton label="New chat" size="header" primary onClick={onNewChat}>
          <SquarePenIcon {...ICON} />
        </IconButton>
      </header>

      {showKindFilter && !searchActive ? (
        <div
          role="group"
          aria-label="Filter conversations"
          className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto px-6 pt-1 pb-2"
        >
          {KIND_CHIPS.map((chip) => {
            const active = kindFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => onKindFilterChange(chip.id)}
                className={`flex h-chip shrink-0 items-center rounded-full px-3 text-ui transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${
                  active
                    ? "bg-popover-chosen text-fg ring-1 ring-inset ring-pill-border"
                    : "bg-soft text-fg-read hover:text-fg"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {showSavedTabs && !searchActive && onSavedTabChange ? (
        <div
          role="tablist"
          aria-label="Saved items"
          className="flex shrink-0 items-center gap-1.5 px-6 pt-1 pb-2"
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
                className={`flex h-chip shrink-0 items-center rounded-full px-3 text-ui transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${
                  active
                    ? "bg-popover-chosen text-fg ring-1 ring-inset ring-pill-border"
                    : "bg-soft text-fg-read hover:text-fg"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 px-2.5 pt-1 pb-3">{listContent}</div>
    </section>
  );
}
