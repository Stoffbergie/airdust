import { Info, MessageSquare, Search } from "lucide-react";

import type { DirectMessageThread } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

function ChatHeaderTitle(props: {
  readonly activeDm: DirectMessageThread | null;
  readonly channelId: string;
  readonly channelName: string;
  readonly subtitle: string;
}) {
  if (props.activeDm !== null) {
    return (
      <>
        <AvatarBadge
          initials={props.activeDm.initials}
          tint={props.activeDm.tint}
          avatarUrl={props.activeDm.avatarUrl}
          size="sm"
        />
        <span className="shrink-0 text-[15px] font-semibold whitespace-nowrap text-ink">
          {props.activeDm.name}
        </span>
        <span className="truncate text-[12.5px] text-ink-muted">· Direct message</span>
      </>
    );
  }
  if (props.channelId.length === 0) {
    return <span className="text-[15px] font-semibold text-ink">Chats</span>;
  }
  return (
    <>
      <ChannelEmblem channelId={props.channelId} size="sm" />
      <span className="shrink-0 text-[15px] font-semibold whitespace-nowrap text-ink">
        {props.channelName}
      </span>
      {props.subtitle.length > 0 && (
        <span className="truncate text-[12.5px] text-ink-muted">· {props.subtitle}</span>
      )}
    </>
  );
}

/** Header bar for `ChatStreamView` showing channel/DM title and right-pane inspector toggles. */
export function ChatHeaderBar(props: {
  readonly activeDm: DirectMessageThread | null;
  readonly channelId: string;
  readonly channelName: string;
  readonly subtitle: string;
  readonly rightPane: "none" | "thread" | "details";
  readonly onOpenSearch: () => void;
  readonly onToggleRightPane: (pane: "thread" | "details") => void;
}) {
  const btnCls = (active: boolean) =>
    `airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] ${
      active
        ? "bg-surface-selected text-ink"
        : "text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
    }`;
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-hairline px-6">
      <div className="inline-flex min-w-0 items-center gap-2.5">
        <ChatHeaderTitle
          activeDm={props.activeDm}
          channelId={props.channelId}
          channelName={props.channelName}
          subtitle={props.subtitle}
        />
      </div>
      {props.channelId.length > 0 && (
        <div className="inline-flex shrink-0 items-center gap-1">
          <IconTooltip label="Search channel" shortcut="⌘K">
            <button
              type="button"
              onClick={props.onOpenSearch}
              aria-label="Search channel"
              className={btnCls(false)}
            >
              <Search size={15.5} strokeWidth={1.85} />
            </button>
          </IconTooltip>
          <IconTooltip label="Toggle thread">
            <button
              type="button"
              onClick={() => props.onToggleRightPane("thread")}
              aria-label="Toggle thread"
              className={btnCls(props.rightPane === "thread")}
            >
              <MessageSquare size={15.5} strokeWidth={1.85} />
            </button>
          </IconTooltip>
          {props.activeDm === null && (
            <IconTooltip label="Channel details">
              <button
                type="button"
                onClick={() => props.onToggleRightPane("details")}
                aria-label="Channel details"
                className={btnCls(props.rightPane === "details")}
              >
                <Info size={15.5} strokeWidth={1.85} />
              </button>
            </IconTooltip>
          )}
        </div>
      )}
    </header>
  );
}
