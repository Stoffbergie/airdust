import type { ActivityItem } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";
import { CommandIcon } from "lucide-react";

import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, SidebarToggleGlyph } from "./ui/icons.tsx";

interface ActivityPaneProps {
  readonly items: ReadonlyArray<ActivityItem>;
  readonly sidebarCollapsed: boolean;
  readonly onToggleSidebar: () => void;
  readonly onOpenPalette: () => void;
  readonly onOpenConversation: (conversationId: string) => void;
}

export function ActivityPane({
  items,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenPalette,
  onOpenConversation,
}: ActivityPaneProps) {
  const nowMillis = useNowMillis();
  const isDesktop = typeof window !== "undefined" && window.teamdustDesktop !== undefined;

  return (
    <main className="reader-ground relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="app-drag flex h-topline shrink-0 items-center justify-between px-actions pt-topline-pad">
        <div className="flex items-center gap-3.5">
          {sidebarCollapsed ? (
            <>
              {isDesktop ? (
                <span className="h-3 w-window-buttons shrink-0" aria-hidden="true" />
              ) : null}
              <IconButton label="Show sidebar" onClick={onToggleSidebar}>
                <SidebarToggleGlyph />
              </IconButton>
            </>
          ) : null}
        </div>
        <IconButton label="Command palette (Cmd+K)" onClick={onOpenPalette}>
          <CommandIcon {...ICON} />
        </IconButton>
      </div>

      <div className="flex-1 overflow-y-auto px-reader pt-2 pb-10">
        <div className="max-w-2xl">
          <header className="pb-6">
            <h1 className="text-subject text-fg">Activity</h1>
            <p className="mt-0.5 text-meta text-secondary">Mentions, replies, and reactions</p>
          </header>

          {items.length === 0 ? (
            <p className="text-body text-secondary">You are all caught up.</p>
          ) : (
            <div className="space-y-0.5">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenConversation(item.conversationId)}
                  className="-mx-3 flex w-[calc(100%+1.5rem)] items-start gap-3 rounded-row px-3 py-3 text-left transition-colors duration-120 ease-(--ease-out-quick) hover:bg-faint"
                >
                  <SenderAvatar label={item.actorName} size={28} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={`truncate text-row ${
                          item.isUnread ? "font-semibold text-fg" : "text-sender-read"
                        }`}
                      >
                        {item.actorName}{" "}
                        <span className="font-normal text-secondary">
                          in {item.conversationTitle}
                        </span>
                      </span>
                      <span className="tabular shrink-0 text-row-meta text-secondary">
                        {formatCompactTimestamp(item.createdAt, nowMillis)}
                      </span>
                    </div>
                    <p
                      className={`mt-0.5 truncate text-label ${
                        item.isUnread ? "text-icon" : "text-row-quiet"
                      }`}
                    >
                      {item.preview}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
