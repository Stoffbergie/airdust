import type { ActivityItem } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";
import { AtSign, Bell, Heart, MessageSquareReply } from "lucide-react";
import { useState } from "react";

import { useNowMillis } from "../lib/useNow.ts";

interface ActivityPaneProps {
  readonly items: ReadonlyArray<ActivityItem>;
  readonly onOpenConversation: (conversationId: string) => void;
}

function activityIcon(kind: ActivityItem["kind"]) {
  if (kind === "mention") return <AtSign className="size-4 text-[var(--accent)]" />;
  if (kind === "reaction") return <Heart className="size-4 text-[var(--amber)]" />;
  if (kind === "reply") return <MessageSquareReply className="size-4 text-[var(--icon)]" />;
  return <Bell className="size-4 text-[var(--icon)]" />;
}

export function ActivityPane({ items, onOpenConversation }: ActivityPaneProps) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const nowMillis = useNowMillis();
  const visible = unreadOnly ? items.filter((item) => item.isUnread) : items;

  return (
    <section className="flex flex-1 flex-col bg-[var(--ground)]">
      <header className="flex items-center justify-between border-b border-[var(--hairline)] px-6 py-4">
        <h1 className="text-[18px] font-semibold tracking-tight text-[var(--fg)]">Activity</h1>
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setUnreadOnly(false)}
            className={`rounded-md px-2.5 py-1 text-[12.5px] ${
              !unreadOnly ? "bg-[var(--open)] font-medium text-[var(--fg)]" : "text-[var(--muted)]"
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setUnreadOnly(true)}
            className={`rounded-md px-2.5 py-1 text-[12.5px] ${
              unreadOnly ? "bg-[var(--open)] font-medium text-[var(--fg)]" : "text-[var(--muted)]"
            }`}
          >
            Unread
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        {visible.length === 0 ? (
          <p className="py-12 text-center text-[13.5px] text-[var(--muted)]">
            You are all caught up.
          </p>
        ) : (
          <div className="mx-auto max-w-2xl space-y-2">
            {visible.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenConversation(item.conversationId)}
                className="flex w-full items-start gap-3 rounded-lg border border-[var(--hairline)] bg-[var(--faint)] px-4 py-3 text-left transition-colors hover:bg-[var(--soft)]"
              >
                <span className="mt-0.5 shrink-0">{activityIcon(item.kind)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13.5px] font-medium text-[var(--fg)]">
                      {item.actorName} · {item.conversationTitle}
                    </span>
                    <span className="shrink-0 text-[11.5px] text-[var(--muted)]">
                      {formatCompactTimestamp(item.createdAt, nowMillis)}
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[13px] text-[var(--secondary)]">
                    {item.preview}
                  </p>
                </div>
                {item.isUnread ? (
                  <span className="mt-1.5 size-2 shrink-0 rounded-full bg-[var(--accent)]" />
                ) : null}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
