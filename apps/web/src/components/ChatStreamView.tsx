import { Info, MessageSquare, Search } from "lucide-react";
import { useState } from "react";

import { resolveThreadParent } from "../lib/useWorkspaceLoaders.ts";
import type {
  ChannelDetailsView,
  ChatChannel,
  ChatEntry,
  DirectMessageThread,
} from "../lib/workspaceTypes.ts";
import { ChatDetailsInspector } from "./ChatDetailsInspector.tsx";
import { ChatListPane } from "./ChatListPane.tsx";
import { ChatMessageRow } from "./ChatMessageRow.tsx";
import { ChatThreadDrawer } from "./ChatThreadDrawer.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

interface ChatStreamViewProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly activeChannelId: string;
  readonly activeThreadParentId: string | null;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly threadReplies: ReadonlyArray<ChatEntry>;
  readonly channelDetails: ChannelDetailsView | null;
  readonly allowSend: boolean;
  readonly onSelectChannel: (id: string) => void;
  readonly onSelectThreadParent: (parentId: string | null) => void;
  readonly onSendChatMessage: (conversationKey: string, body: string) => Promise<boolean>;
  readonly onAddThreadReply: (
    channelId: string,
    parentId: string,
    body: string,
  ) => Promise<boolean>;
  readonly onToggleReaction: (channelId: string, itemId: string, emoji: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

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
  if (props.channelId.length > 0) {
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
  return <span className="text-[15px] font-semibold text-ink">Chats</span>;
}

function ChatHeaderBar(props: {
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

function ChatMessagesTimeline(props: {
  readonly channelId: string;
  readonly channelName: string;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly onOpenThread: (parentId: string) => void;
  readonly onToggleReaction: (itemId: string, emoji: string) => void;
}) {
  if (props.channelId.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-8 text-center text-[13.5px] text-ink-muted">
        Connect Microsoft Teams or Slack in Settings to read channels here.
      </div>
    );
  }
  if (props.messages.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto">
        <div className="px-7 py-10 text-[13.5px] text-ink-muted">
          No messages in {props.channelName} yet.
        </div>
      </div>
    );
  }
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="flex min-h-full w-full flex-col justify-end gap-0.5 px-7 py-5">
        {props.messages.map((msg, idx) => (
          <div key={msg.id}>
            {(idx === 0 || props.messages[idx - 1]?.dayLabel !== msg.dayLabel) && (
              <div className="my-3 flex items-center gap-3 text-[11.5px] font-medium text-ink-muted">
                <span className="h-px flex-1 bg-hairline" />
                <span>{msg.dayLabel}</span>
                <span className="h-px flex-1 bg-hairline" />
              </div>
            )}
            <ChatMessageRow
              msg={msg}
              onOpenThread={() => props.onOpenThread(msg.id)}
              onToggleReaction={(emoji) => props.onToggleReaction(msg.id, emoji)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function resolveActiveChatMeta(props: ChatStreamViewProps) {
  const activeDm = props.directMessages.find((dm) => dm.id === props.activeChannelId) ?? null;
  const activeChannel =
    props.channels.find((ch) => ch.id === props.activeChannelId) ?? props.channels[0];
  const detailsSubtitle =
    props.channelDetails !== null
      ? `${props.channelDetails.sourceLabel} · ${String(props.channelDetails.memberCount)} members`
      : (activeChannel?.workspaceName ?? "");
  return {
    activeDm,
    channelId: activeDm?.id ?? activeChannel?.id ?? "",
    channelName: activeDm?.name ?? activeChannel?.name ?? "Chats",
    subtitle: detailsSubtitle,
    lockedWorkspace: activeDm !== null ? "Direct message" : (activeChannel?.workspaceName ?? ""),
  };
}

/**
 * Live Teams & Slack chat workspace matching Doop `05` / `05b` (shared header above details
 * inspector, full-height 392px thread drawer, centered date rules).
 */
export function ChatStreamView(props: ChatStreamViewProps) {
  const [rightPane, setRightPane] = useState<"none" | "thread" | "details">("details");
  const meta = resolveActiveChatMeta(props);
  const resolvedParentId = resolveThreadParent(props.activeThreadParentId, props.messages);
  const parentMessage =
    resolvedParentId !== null ? props.messages.find((m) => m.id === resolvedParentId) : undefined;
  const showDetails =
    rightPane === "details" && meta.activeDm === null && props.channelDetails !== null;
  const showThread = rightPane === "thread" && resolvedParentId !== null;
  let activeRightPane: "none" | "thread" | "details" = "none";
  if (showDetails) activeRightPane = "details";
  else if (showThread) activeRightPane = "thread";

  const openThreadFor = (parentId: string) => {
    props.onSelectThreadParent(parentId);
    setRightPane("thread");
  };

  const selectConversation = (id: string) => {
    props.onSelectThreadParent(null);
    if (rightPane === "thread") setRightPane("none");
    props.onSelectChannel(id);
  };

  return (
    <>
      <ChatListPane
        channels={props.channels}
        directMessages={props.directMessages}
        activeChannelId={meta.channelId}
        activeDmId={meta.activeDm?.id ?? null}
        onSelectChannel={selectConversation}
        onSelectDm={selectConversation}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      <main className="airdust-sheet-canvas flex min-w-0 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <ChatHeaderBar
            activeDm={meta.activeDm}
            channelId={meta.channelId}
            channelName={meta.channelName}
            subtitle={meta.subtitle}
            rightPane={activeRightPane}
            onOpenSearch={props.onOpenSearch}
            onToggleRightPane={(pane) => setRightPane((prev) => (prev === pane ? "none" : pane))}
          />
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <ChatMessagesTimeline
                channelId={meta.channelId}
                channelName={meta.channelName}
                messages={props.messages}
                onOpenThread={openThreadFor}
                onToggleReaction={(itemId, emoji) =>
                  props.onToggleReaction(meta.channelId, itemId, emoji)
                }
              />
              {meta.channelId.length > 0 && (
                <div className={showThread ? "opacity-65" : ""}>
                  <LockedComposerBar
                    key={meta.channelId}
                    placeholder={`Message ${meta.channelName}...`}
                    lockedAccount={meta.lockedWorkspace}
                    allowSend={props.allowSend}
                    onSend={(body) => props.onSendChatMessage(meta.channelId, body)}
                  />
                </div>
              )}
            </div>
            {showDetails && props.channelDetails !== null && (
              <ChatDetailsInspector details={props.channelDetails} onStartDm={selectConversation} />
            )}
          </div>
        </div>
        {showThread && resolvedParentId !== null && (
          <ChatThreadDrawer
            key={`${meta.channelId}:${resolvedParentId}`}
            parentMessage={parentMessage}
            replies={props.threadReplies}
            workspaceLabel={meta.lockedWorkspace}
            onAddReply={(body) => props.onAddThreadReply(meta.channelId, resolvedParentId, body)}
            onClose={() => setRightPane("none")}
          />
        )}
      </main>
    </>
  );
}
