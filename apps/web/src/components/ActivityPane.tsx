import { CheckIcon, CornerUpLeftIcon, SendHorizontalIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Account, ActivityItem } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";

import {
  type ActivityFilter,
  filterActivityGroups,
  type GroupedActivityRow,
  groupActivityItems,
} from "../lib/activityGroups.ts";
import { formatExact } from "../lib/dayWords.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { MARKER_ICON, SMALL_ICON } from "./ui/icons.tsx";
import { PaneHeader } from "./ui/pane-header.tsx";

export interface ActivityOpenTarget {
  readonly tenantId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly rootMessageId: string | null;
  readonly itemIds: ReadonlyArray<string>;
}

interface ActivityPaneProps {
  readonly items: ReadonlyArray<ActivityItem>;
  readonly accounts: ReadonlyArray<Account>;
  readonly activeTenantId: string | null;
  readonly showAllAccounts: boolean;
  readonly isReadOnly: boolean;
  readonly sidebarCollapsed: boolean;
  readonly shortcutsDisabled?: boolean;
  readonly onToggleSidebar: () => void;
  readonly onToggleAllAccounts: () => void;
  readonly onOpenItem: (target: ActivityOpenTarget) => void;
  readonly onMarkItemsRead: (tenantId: string, itemIds: ReadonlyArray<string>) => void;
  readonly onMarkAllRead: () => void;
  readonly onQuickReply: (input: {
    readonly tenantId: string;
    readonly conversationId: string;
    readonly messageId: string;
    readonly rootMessageId: string | null;
    readonly text: string;
    readonly itemIds: ReadonlyArray<string>;
  }) => Promise<boolean>;
}

const ACTION_WORDS: Record<ActivityItem["kind"], string> = {
  mention: "mentioned you",
  reaction: "reacted",
  reply: "replied",
  unread: "wrote",
};

const FILTER_TABS: ReadonlyArray<{ readonly id: ActivityFilter; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "needsReply", label: "Needs reply" },
  { id: "mention", label: "Mentions" },
  { id: "reply", label: "Replies" },
  { id: "reaction", label: "Reactions" },
];

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.closest(
      "button, a, input, textarea, select, [role='button'], [role='tab'], [contenteditable='true']",
    ) !== null
  );
}

function accountShortLabel(account: Account | undefined): string | null {
  if (account === undefined) return null;
  const domain = account.upn.split("@")[1]?.split(".")[0]?.trim();
  if (domain && domain.length > 0) return domain;
  return account.displayName || null;
}

export function ActivityPane({
  items,
  accounts,
  activeTenantId,
  showAllAccounts,
  isReadOnly,
  sidebarCollapsed,
  shortcutsDisabled = false,
  onToggleSidebar,
  onToggleAllAccounts,
  onOpenItem,
  onMarkItemsRead,
  onMarkAllRead,
  onQuickReply,
}: ActivityPaneProps) {
  const nowMillis = useNowMillis();
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [replyRowId, setReplyRowId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replySending, setReplySending] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const replySeqRef = useRef(0);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const grouped = useMemo(() => groupActivityItems(items), [items]);
  const visible = useMemo(() => filterActivityGroups(grouped, filter), [grouped, filter]);

  const unreadCount = useMemo(
    () => grouped.reduce((total, row) => total + (row.isUnread ? 1 : 0), 0),
    [grouped],
  );
  const needsReplyCount = useMemo(
    () =>
      grouped.reduce(
        (total, row) =>
          total + (row.isUnread && (row.kind === "mention" || row.kind === "reply") ? 1 : 0),
        0,
      ),
    [grouped],
  );

  const accountByTenantId = useMemo(() => {
    const map = new Map<string, Account>();
    for (const account of accounts) {
      map.set(account.tenantId, account);
    }
    return map;
  }, [accounts]);

  const activeIndex = useMemo(() => {
    if (visible.length === 0) return -1;
    if (activeId === null) return 0;
    const idx = visible.findIndex((row) => row.id === activeId);
    return idx >= 0 ? idx : 0;
  }, [activeId, visible]);

  const activeRow: GroupedActivityRow | null =
    activeIndex >= 0 ? (visible[activeIndex] ?? null) : null;

  const resetReplyComposer = useCallback((nextRowId: string | null) => {
    replySeqRef.current += 1;
    setReplyRowId(nextRowId);
    setReplyText("");
    setReplySending(false);
    setReplyError(null);
  }, []);

  useEffect(() => {
    if (shortcutsDisabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableElement(event.target)) return;

      if (event.key === "j" || event.key === "ArrowDown") {
        if (visible.length === 0) return;
        event.preventDefault();
        const nextIndex = Math.min(visible.length - 1, Math.max(0, activeIndex) + 1);
        const nextRow = visible[nextIndex];
        if (nextRow !== undefined) {
          setActiveId(nextRow.id);
          const rowEl = rowRefs.current.get(nextRow.id);
          rowEl?.scrollIntoView({ block: "nearest" });
          rowEl?.querySelector("button")?.focus({ preventScroll: true });
        }
        return;
      }

      if (event.key === "k" || event.key === "ArrowUp") {
        if (visible.length === 0) return;
        event.preventDefault();
        const nextIndex = Math.max(0, activeIndex - 1);
        const nextRow = visible[nextIndex];
        if (nextRow !== undefined) {
          setActiveId(nextRow.id);
          const rowEl = rowRefs.current.get(nextRow.id);
          rowEl?.scrollIntoView({ block: "nearest" });
          rowEl?.querySelector("button")?.focus({ preventScroll: true });
        }
        return;
      }

      if (event.key === "Enter" && activeRow !== null) {
        if (isInteractiveControl(event.target)) return;
        event.preventDefault();
        onOpenItem({
          tenantId: activeRow.tenantId,
          conversationId: activeRow.conversationId,
          messageId: activeRow.messageId,
          rootMessageId: activeRow.rootMessageId,
          itemIds: activeRow.itemIds,
        });
        return;
      }

      if (event.key === "e" && !event.shiftKey && activeRow !== null && activeRow.isUnread) {
        event.preventDefault();
        onMarkItemsRead(activeRow.tenantId, activeRow.itemIds);
        return;
      }

      if (event.key === "E" && event.shiftKey && unreadCount > 0) {
        event.preventDefault();
        onMarkAllRead();
        return;
      }

      if (event.key === "r" && !event.shiftKey && activeRow !== null && !isReadOnly) {
        event.preventDefault();
        resetReplyComposer(activeRow.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    activeIndex,
    activeRow,
    isReadOnly,
    onMarkAllRead,
    onMarkItemsRead,
    onOpenItem,
    resetReplyComposer,
    shortcutsDisabled,
    unreadCount,
    visible,
  ]);

  const submitQuickReply = async (row: GroupedActivityRow) => {
    const trimmed = replyText.trim();
    if (trimmed.length === 0 || replySending) return;
    const seq = ++replySeqRef.current;
    setReplySending(true);
    setReplyError(null);
    const ok = await onQuickReply({
      tenantId: row.tenantId,
      conversationId: row.conversationId,
      messageId: row.messageId,
      rootMessageId: row.rootMessageId,
      text: trimmed,
      itemIds: row.itemIds,
    });
    if (replySeqRef.current !== seq) return;
    setReplySending(false);
    if (!ok) {
      setReplyError("Couldn’t send reply. Check your connection and try again.");
      return;
    }
    setReplyRowId(null);
    setReplyText("");
  };

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <PaneHeader title="Activity" onShowSidebar={sidebarCollapsed ? onToggleSidebar : undefined}>
        {unreadCount > 0 ? (
          <Button tone="plain" onClick={onMarkAllRead} className="app-no-drag">
            Mark all read
          </Button>
        ) : null}
      </PaneHeader>

      <div className="shrink-0 border-b border-hairline px-reader">
        <div className="flex max-w-[880px] flex-wrap items-center justify-between gap-3 py-2">
          <div
            role="tablist"
            aria-label="Activity filters"
            className="flex flex-wrap items-center gap-4"
          >
            {FILTER_TABS.map((tab) => {
              const selected = filter === tab.id;
              let badge = 0;
              if (tab.id === "unread") badge = unreadCount;
              else if (tab.id === "needsReply") badge = needsReplyCount;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setFilter(tab.id)}
                  className={`flex items-baseline gap-1.5 py-0.5 text-label focus-inset transition-colors duration-120 ${
                    selected ? "font-semibold text-fg" : "text-secondary hover:text-fg"
                  }`}
                >
                  <span>{tab.label}</span>
                  {badge > 0 ? <span className="text-meta text-muted tabular">{badge}</span> : null}
                </button>
              );
            })}
          </div>

          {accounts.length > 1 ? (
            <button
              type="button"
              aria-pressed={showAllAccounts}
              onClick={onToggleAllAccounts}
              className={`py-0.5 text-label focus-inset transition-colors duration-120 ${
                showAllAccounts ? "font-semibold text-fg" : "text-secondary hover:text-fg"
              }`}
            >
              All accounts
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-reader pt-3 pb-10">
        {visible.length === 0 ? (
          <p className="pt-2 text-ui text-secondary">
            {filter === "all"
              ? "No mentions, replies or reactions yet."
              : "Nothing here right now."}
          </p>
        ) : (
          <ul className="-mx-3 flex max-w-[880px] flex-col gap-0.5">
            {visible.map((row) => {
              const isSelected = activeRow?.id === row.id;
              const isReplying = replyRowId === row.id;
              const showThreadCue =
                row.preview.length > 0 && (row.kind === "mention" || row.kind === "reply");
              const isOtherTenant = activeTenantId !== null && row.tenantId !== activeTenantId;
              const tenantTag = isOtherTenant
                ? accountShortLabel(accountByTenantId.get(row.tenantId))
                : null;

              return (
                <li key={row.id}>
                  <div
                    ref={(node) => {
                      if (node !== null) rowRefs.current.set(row.id, node);
                      else rowRefs.current.delete(row.id);
                    }}
                    data-activity-row
                    data-activity-selected={isSelected ? "true" : undefined}
                    className={`group flex items-start gap-3 rounded-row px-3 py-2.5 transition-colors duration-120 ease-(--ease-out-quick) ${
                      isSelected ? "bg-open" : "hover:bg-faint"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(row.id);
                        onOpenItem({
                          tenantId: row.tenantId,
                          conversationId: row.conversationId,
                          messageId: row.messageId,
                          rootMessageId: row.rootMessageId,
                          itemIds: row.itemIds,
                        });
                      }}
                      className="flex min-w-0 flex-1 items-start gap-3 rounded-row text-left focus-inset"
                    >
                      <SenderAvatar label={row.primaryActor} size={32} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <p className="min-w-0 flex-1 truncate text-ui text-secondary">
                            <span
                              className={row.isUnread ? "font-semibold text-fg" : "text-fg-read"}
                            >
                              {row.actorLabel}
                            </span>{" "}
                            {ACTION_WORDS[row.kind]}
                            {row.conversationTitle === row.primaryActor ? null : (
                              <>
                                {" in "}
                                <span className={row.isUnread ? "text-fg" : "text-fg-read"}>
                                  {row.conversationTitle}
                                </span>
                              </>
                            )}
                          </p>
                          {tenantTag !== null ? (
                            <span className="shrink-0 text-meta text-muted">{tenantTag}</span>
                          ) : null}
                          <time
                            dateTime={row.createdAt}
                            title={formatExact(row.createdAt)}
                            className={`shrink-0 text-meta tabular ${
                              row.isUnread ? "text-fg-read" : "text-muted"
                            }`}
                          >
                            {formatCompactTimestamp(row.createdAt, nowMillis)}
                          </time>
                        </div>
                        {showThreadCue ? (
                          <p
                            className={`mt-1 truncate border-l border-hairline-strong pl-2.5 text-label ${
                              row.isUnread ? "text-fg-read" : "text-muted"
                            }`}
                          >
                            {row.preview}
                          </p>
                        ) : (
                          <p
                            className={`mt-0.5 truncate text-label ${
                              row.isUnread ? "text-fg-read" : "text-muted"
                            }`}
                          >
                            {row.preview}
                          </p>
                        )}
                      </div>
                    </button>

                    <div
                      className={`flex w-14 shrink-0 items-center justify-end gap-0.5 transition-opacity duration-120 ${
                        isSelected || isReplying
                          ? "opacity-100"
                          : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                      }`}
                    >
                      {!isReadOnly ? (
                        <IconButton
                          label="Reply inline"
                          size="small"
                          onClick={() => {
                            setActiveId(row.id);
                            resetReplyComposer(isReplying ? null : row.id);
                          }}
                        >
                          <CornerUpLeftIcon {...SMALL_ICON} aria-hidden="true" />
                        </IconButton>
                      ) : null}
                      {row.isUnread ? (
                        <IconButton
                          label="Mark as read"
                          size="small"
                          onClick={() => onMarkItemsRead(row.tenantId, row.itemIds)}
                        >
                          <CheckIcon {...SMALL_ICON} aria-hidden="true" />
                        </IconButton>
                      ) : null}
                    </div>
                  </div>

                  {isReplying ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void submitQuickReply(row);
                      }}
                      className="mt-1 mb-2 ml-11 border-l border-hairline-strong pl-3"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          autoFocus
                          value={replyText}
                          onChange={(event) => setReplyText(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Escape") {
                              event.preventDefault();
                              resetReplyComposer(null);
                            }
                          }}
                          readOnly={replySending}
                          aria-busy={replySending}
                          placeholder={`Reply in ${row.conversationTitle}…`}
                          aria-label={`Reply in ${row.conversationTitle}`}
                          className="h-8 min-w-0 flex-1 rounded-button border border-hairline-strong bg-field px-2.5 text-ui text-fg transition-colors duration-120 outline-none select-text focus:border-muted"
                        />
                        <IconButton
                          label="Send reply"
                          size="small"
                          disabled={replySending || replyText.trim().length === 0}
                          onClick={() => void submitQuickReply(row)}
                        >
                          <SendHorizontalIcon {...MARKER_ICON} aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          label="Cancel reply"
                          size="small"
                          onClick={() => resetReplyComposer(null)}
                        >
                          <XIcon {...MARKER_ICON} aria-hidden="true" />
                        </IconButton>
                      </div>
                      {replyError !== null ? (
                        <p role="alert" className="mt-1 text-meta text-danger">
                          {replyError}
                        </p>
                      ) : null}
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
