import type { ActivityItem } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";

import { formatExact } from "../lib/dayWords.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { PaneHeader } from "./ui/pane-header.tsx";

interface ActivityPaneProps {
  readonly items: ReadonlyArray<ActivityItem>;
  readonly sidebarCollapsed: boolean;
  readonly onToggleSidebar: () => void;
  readonly onOpenConversation: (conversationId: string) => void;
}

const ACTION_WORDS: Record<ActivityItem["kind"], string> = {
  mention: "mentioned you",
  reaction: "reacted",
  reply: "replied",
  unread: "wrote",
};

export function ActivityPane({
  items,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenConversation,
}: ActivityPaneProps) {
  const nowMillis = useNowMillis();

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <PaneHeader title="Activity" onShowSidebar={sidebarCollapsed ? onToggleSidebar : undefined} />

      <div className="min-h-0 flex-1 overflow-y-auto px-reader pt-3 pb-10">
        {items.length === 0 ? (
          <p className="pt-2 text-ui text-secondary">No mentions, replies or reactions yet.</p>
        ) : (
          <ul className="-mx-3 flex max-w-[880px] flex-col gap-0.5">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  data-activity-row
                  onClick={() => onOpenConversation(item.conversationId)}
                  className="focus-inset flex h-row w-full items-center gap-3 rounded-row px-3 text-left transition-colors duration-120 ease-(--ease-out-quick) hover:bg-faint"
                >
                  <SenderAvatar label={item.actorName} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <p className="min-w-0 flex-1 truncate text-ui text-secondary">
                        <span className={item.isUnread ? "font-semibold text-fg" : "text-fg-read"}>
                          {item.actorName}
                        </span>{" "}
                        {ACTION_WORDS[item.kind]}
                        {item.conversationTitle === item.actorName ? null : (
                          <>
                            {" in "}
                            <span className={item.isUnread ? "text-fg" : "text-fg-read"}>
                              {item.conversationTitle}
                            </span>
                          </>
                        )}
                      </p>
                      <time
                        dateTime={item.createdAt}
                        title={formatExact(item.createdAt)}
                        className={`tabular shrink-0 text-meta ${
                          item.isUnread ? "text-fg-read" : "text-muted"
                        }`}
                      >
                        {formatCompactTimestamp(item.createdAt, nowMillis)}
                      </time>
                    </div>
                    <p
                      className={`truncate text-label ${
                        item.isUnread ? "text-fg-read" : "text-muted"
                      }`}
                    >
                      {item.preview}
                    </p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
