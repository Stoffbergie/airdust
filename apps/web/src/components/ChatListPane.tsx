import type { ChatChannel, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

interface ChatListPaneProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly activeChannelId: string;
  readonly activeDmId: string | null;
  readonly onSelectChannel: (id: string) => void;
  readonly onSelectDm: (id: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

const PRESENCE_DOT: Record<string, string> = {
  online: "bg-ok",
  idle: "bg-overlap",
  dnd: "bg-danger",
  offline: "bg-ink-faint",
  unknown: "bg-transparent",
};

function channelRowTone(selected: boolean, unread: number): string {
  if (selected) return "bg-surface-selected font-semibold text-ink";
  if (unread > 0) return "font-medium text-ink";
  return "font-normal text-ink-secondary";
}

function describeRowNote(chat: { readonly unread: number; readonly hasUnsent: boolean }): string {
  if (chat.hasUnsent) return "Not sent";
  return chat.unread > 0 ? String(chat.unread) : "";
}

interface WorkspaceChannelGroup {
  readonly key: string;
  readonly name: string;
  readonly channels: Array<ChatChannel>;
}

function groupChannelsByWorkspace(
  channels: ReadonlyArray<ChatChannel>,
): ReadonlyArray<WorkspaceChannelGroup> {
  const groups = new Map<string, WorkspaceChannelGroup>();
  for (const channel of channels) {
    const key = `${channel.accountId}:${channel.workspaceName}`;
    const group = groups.get(key) ?? { key, name: channel.workspaceName, channels: [] };
    group.channels.push(channel);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Names that need their workspace beside them, because two conversations carry the same one. */
function listSharedNames(chats: ReadonlyArray<DirectMessageThread>): ReadonlySet<string> {
  const names = chats.map((chat) => chat.name);
  return new Set(names.filter((name, index) => names.indexOf(name) !== index));
}

function DirectMessagesList(props: {
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly activeDmId: string | null;
  readonly onSelectDm: (id: string) => void;
}) {
  if (props.directMessages.length === 0) return null;
  const sharedNames = listSharedNames(props.directMessages);
  return (
    <>
      <div className="mt-5 px-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
        Direct messages
      </div>
      <div className="flex flex-col gap-0.5">
        {props.directMessages.map((dm) => {
          const selected = props.activeDmId === dm.id;
          return (
            <button
              key={dm.id}
              type="button"
              onClick={() => props.onSelectDm(dm.id)}
              className={`airdust-row flex h-[34px] cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 text-left ${channelRowTone(
                selected,
                dm.unread,
              )}`}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <div className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center">
                  <AvatarBadge
                    initials={dm.initials}
                    tint={dm.tint}
                    avatarUrl={dm.avatarUrl}
                    size="sm"
                  />
                  {dm.presence !== "unknown" && (
                    <span
                      className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--sheet-list)] ${
                        PRESENCE_DOT[dm.presence] ?? "bg-transparent"
                      }`}
                    />
                  )}
                </div>
                <span className="truncate text-[13px]">
                  {dm.name}
                  {sharedNames.has(dm.name) && (
                    <span className="text-[11.5px] font-normal text-ink-muted">
                      {" "}
                      · {dm.workspaceName}
                    </span>
                  )}
                </span>
              </span>
              <span className="shrink-0 text-[11px] text-ink-muted tabular-nums">
                {describeRowNote(dm) || dm.time}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/**
 * Chats column listing live Teams and Slack channels grouped by workspace plus DMs with presence
 * dots.
 */
export function ChatListPane({
  channels,
  directMessages,
  activeChannelId,
  activeDmId,
  onSelectChannel,
  onSelectDm,
  onOpenSearch,
  onOpenCompose,
}: ChatListPaneProps) {
  const workspaces = groupChannelsByWorkspace(channels);
  const isEmpty = channels.length === 0 && directMessages.length === 0;

  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar title="Chats" onOpenSearch={onOpenSearch} onOpenCompose={onOpenCompose} />
      {isEmpty ? (
        <div className="flex flex-1 flex-col items-start px-4 py-4 text-[12.5px] text-ink-muted">
          No chat channels connected yet.
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-y-auto px-2 py-2.5">
          {workspaces.map((workspace, idx) => (
            <div key={workspace.key} className={idx === 0 ? "" : "mt-4"}>
              <div className="px-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
                {workspace.name}
              </div>
              <div className="flex flex-col gap-0.5">
                {workspace.channels.map((ch) => {
                  const selected = activeDmId === null && ch.id === activeChannelId;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onSelectChannel(ch.id)}
                      className={`airdust-row flex h-[31px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] ${channelRowTone(
                        selected,
                        ch.unread,
                      )}`}
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <ChannelEmblem channelId={ch.id} size="sm" />
                        <span className="truncate">{ch.name}</span>
                      </span>
                      <span className="shrink-0 text-[11.5px] font-medium text-ink-muted tabular-nums">
                        {describeRowNote(ch)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <DirectMessagesList
            directMessages={directMessages}
            activeDmId={activeDmId}
            onSelectDm={onSelectDm}
          />
        </div>
      )}
    </section>
  );
}
