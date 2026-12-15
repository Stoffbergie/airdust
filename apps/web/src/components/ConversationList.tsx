import { LegendList } from "@legendapp/list/react";
import type { Conversation, ConversationKind, PresenceInfo } from "@teamdust/contracts";
import { initialsFromLabel } from "@teamdust/shared/avatarMri";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";
import { Bookmark, Clock, Hash, Plus, Star, Users, Video } from "lucide-react";
import { useMemo } from "react";

import { useNowMillis } from "../lib/useNow.ts";

export type ChatKindFilter = "all" | "dm" | "group" | "meeting";

interface ConversationListProps {
  readonly heading: string;
  readonly conversations: ReadonlyArray<Conversation>;
  readonly selectedId: string | null;
  readonly presenceByMri: Readonly<Record<string, PresenceInfo>>;
  readonly showKindFilter: boolean;
  readonly kindFilter: ChatKindFilter;
  readonly query: string;
  readonly onKindFilterChange: (filter: ChatKindFilter) => void;
  readonly onQueryChange: (query: string) => void;
  readonly onSelect: (conversationId: string) => void;
  readonly onNewChat: () => void;
}

const PRESENCE_DOT: Readonly<Record<string, string>> = {
  Available: "bg-emerald-500",
  Busy: "bg-rose-500",
  DoNotDisturb: "bg-rose-600",
  BeRightBack: "bg-amber-500",
  Away: "bg-amber-400",
};

function kindIcon(kind: ConversationKind) {
  if (kind === "channel") return <Hash className="size-3.5 text-[var(--icon)]" />;
  if (kind === "meeting") return <Video className="size-3.5 text-[var(--icon)]" />;
  if (kind === "group") return <Users className="size-3.5 text-[var(--icon)]" />;
  return null;
}

export function ConversationList({
  heading,
  conversations,
  selectedId,
  presenceByMri,
  showKindFilter,
  kindFilter,
  query,
  onKindFilterChange,
  onQueryChange,
  onSelect,
  onNewChat,
}: ConversationListProps) {
  const nowMillis = useNowMillis();
  const listData = useMemo(() => [...conversations], [conversations]);

  return (
    <section
      aria-label={heading}
      className="flex h-full w-80 shrink-0 flex-col border-r border-[var(--hairline)] bg-[var(--ground)]"
    >
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <h2 className="text-[16px] font-semibold tracking-tight text-[var(--fg)]">{heading}</h2>
        <button
          type="button"
          onClick={onNewChat}
          aria-label="New chat"
          className="rounded-md p-1.5 text-[var(--icon)] transition-colors hover:bg-[var(--soft)] hover:text-[var(--fg)]"
        >
          <Plus className="size-4" />
        </button>
      </div>

      <div className="space-y-2 px-3 pb-2.5">
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Filter conversations..."
          className="w-full rounded-md border border-[var(--hairline-strong)] bg-[var(--faint)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] placeholder:text-[var(--muted)] outline-none focus:border-[var(--accent)]"
        />
        {showKindFilter ? (
          <div className="flex gap-1">
            {(
              [
                { id: "all", label: "All" },
                { id: "dm", label: "Direct" },
                { id: "group", label: "Groups" },
                { id: "meeting", label: "Meetings" },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => onKindFilterChange(chip.id)}
                className={`rounded-md px-2 py-0.5 text-[12px] transition-colors ${
                  kindFilter === chip.id
                    ? "bg-[var(--open)] font-medium text-[var(--fg)]"
                    : "text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--fg)]"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1">
        {listData.length === 0 ? (
          <div className="px-4 py-10 text-center text-[13px] text-[var(--muted)]">
            No conversations here.
          </div>
        ) : (
          <LegendList
            data={listData}
            keyExtractor={(item) => item.id}
            estimatedItemSize={66}
            extraData={selectedId}
            recycleItems
            style={{ height: "100%" }}
            renderItem={({ item }) => {
              const selected = item.id === selectedId;
              const presence = item.otherMri ? presenceByMri[item.otherMri] : undefined;
              const presenceDotClass = presence ? PRESENCE_DOT[presence.availability] : undefined;
              const icon = kindIcon(item.kind);
              const timestamp = item.lastMessageAt
                ? formatCompactTimestamp(item.lastMessageAt, nowMillis)
                : "";
              return (
                <div className="px-2 py-0.5">
                  <button
                    type="button"
                    onClick={() => onSelect(item.id)}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      selected ? "bg-[var(--open)]" : "hover:bg-[var(--faint)]"
                    }`}
                  >
                    <div className="relative mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--soft)] text-[11px] font-semibold text-[var(--fg-read)]">
                      {icon ?? initialsFromLabel(item.title)}
                      {presenceDotClass ? (
                        <span
                          className={`absolute right-0 bottom-0 size-2.5 rounded-full ring-2 ring-[var(--ground)] ${presenceDotClass}`}
                        />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-[13.5px] ${
                            item.isUnread || item.unreadCount > 0
                              ? "font-semibold text-[var(--fg)]"
                              : "font-medium text-[var(--fg-read)]"
                          }`}
                        >
                          {item.teamName ? `${item.teamName} / ${item.title}` : item.title}
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums text-[var(--muted)]">
                          {timestamp}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] text-[var(--muted)]">
                          {item.lastMessageText || "No messages yet"}
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {item.favorite ? <Star className="size-3 text-[var(--amber)]" /> : null}
                          {item.saved ? <Bookmark className="size-3 text-[var(--accent)]" /> : null}
                          {item.snoozedUntil ? (
                            <Clock className="size-3 text-[var(--muted)]" />
                          ) : null}
                          {item.isUnread || item.unreadCount > 0 ? (
                            <span className="size-2 rounded-full bg-[var(--accent)]" />
                          ) : null}
                        </span>
                      </div>
                    </div>
                  </button>
                </div>
              );
            }}
          />
        )}
      </div>
    </section>
  );
}
