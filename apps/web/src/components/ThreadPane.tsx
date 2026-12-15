import { LegendList } from "@legendapp/list/react";
import type { Conversation, Message, MessageMention, PresenceInfo } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";
import {
  BookmarkIcon,
  CheckCheckIcon,
  ClockIcon,
  CommandIcon,
  HashIcon,
  MailOpenIcon,
  MessageSquareReplyIcon,
  PencilIcon,
  ReplyIcon,
  StarIcon,
  Trash2Icon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useMemo, useState } from "react";

import { useNowMillis } from "../lib/useNow.ts";
import { MessageComposer } from "./MessageComposer.tsx";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, SidebarToggleGlyph } from "./ui/icons.tsx";

const REACTION_CHOICES: ReadonlyArray<{ readonly key: string; readonly emoji: string }> = [
  { key: "like", emoji: "👍" },
  { key: "heart", emoji: "❤️" },
  { key: "laugh", emoji: "😂" },
  { key: "surprised", emoji: "😮" },
  { key: "sad", emoji: "😢" },
  { key: "angry", emoji: "😠" },
];

function reactionEmoji(key: string): string {
  return REACTION_CHOICES.find((choice) => choice.key === key)?.emoji ?? key;
}

interface TypingUser {
  readonly userMri: string;
  readonly displayName: string;
}

function formatTypingLabel(users: ReadonlyArray<TypingUser>): string | null {
  if (users.length === 0) return null;
  if (users.length === 1) return `${users[0]?.displayName ?? "Someone"} is typing…`;
  if (users.length === 2) {
    return `${users[0]?.displayName ?? "Someone"} and ${users[1]?.displayName ?? "someone"} are typing…`;
  }
  return `${users.length} people are typing…`;
}

interface ThreadPaneProps {
  readonly conversation: Conversation | null;
  readonly messages: ReadonlyArray<Message>;
  readonly hasMoreMessages?: boolean;
  readonly loadingOlderMessages?: boolean;
  readonly typingUsers?: ReadonlyArray<TypingUser>;
  readonly threadRoot: Message | null;
  readonly threadReplies: ReadonlyArray<Message>;
  readonly presenceByMri: Readonly<Record<string, PresenceInfo>>;
  readonly replyTo: Message | null;
  readonly showSidebarToggle?: boolean;
  readonly onToggleSidebar?: () => void;
  readonly onOpenPalette: () => void;
  readonly onLoadOlderMessages?: () => void;
  readonly onSetReplyTo: (message: Message | null) => void;
  readonly onOpenThread: (message: Message | null) => void;
  readonly onSendMessage: (payload: {
    readonly html: string;
    readonly mentions: ReadonlyArray<MessageMention>;
    readonly rootMessageId?: string | undefined;
  }) => Promise<boolean>;
  readonly onSendAttachment: (file: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly dataBase64: string;
  }) => Promise<boolean>;
  readonly onEditMessage: (messageId: string, content: string) => Promise<boolean>;
  readonly onDeleteMessage: (messageId: string) => Promise<void>;
  readonly onToggleReaction: (
    messageId: string,
    reactionKey: string,
    currentlyReacted: boolean,
  ) => Promise<void>;
  readonly onToggleRead: () => void;
  readonly onToggleFavorite: () => void;
  readonly onToggleSaved: () => void;
  readonly onOpenSnooze: () => void;
}

interface MessageRowProps {
  readonly item: Message;
  readonly isChannel: boolean;
  readonly isDirectChat: boolean;
  readonly showSeenState: boolean;
  readonly nowMillis: number;
  readonly onSetReplyTo: (message: Message) => void;
  readonly onOpenThread: (message: Message) => void;
  readonly onEditMessage: (messageId: string, content: string) => Promise<boolean>;
  readonly onDeleteMessage: (messageId: string) => Promise<void>;
  readonly onToggleReaction: (
    messageId: string,
    reactionKey: string,
    currentlyReacted: boolean,
  ) => Promise<void>;
}

function MessageRow({
  item,
  isChannel,
  isDirectChat,
  showSeenState,
  nowMillis,
  onSetReplyTo,
  onOpenThread,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
}: MessageRowProps) {
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const startEdit = () => {
    setEditDraft(item.plainText);
    setEditing(true);
  };

  const commitEdit = async () => {
    const trimmed = editDraft.trim();
    if (trimmed.length === 0 || saving) return;
    setSaving(true);
    const ok = await onEditMessage(item.id, trimmed);
    setSaving(false);
    if (ok) {
      setEditing(false);
      setEditDraft("");
    }
  };

  const time = formatCompactTimestamp(item.createdAt, nowMillis);
  let messageBody: React.ReactNode;
  if (item.deleted) {
    messageBody = <p className="mt-1 text-body italic text-secondary">This message was deleted.</p>;
  } else if (editing) {
    messageBody = (
      <div className="mt-2 space-y-2.5">
        <textarea
          value={editDraft}
          onChange={(event) => setEditDraft(event.target.value)}
          rows={2}
          className="w-full select-text rounded-row border border-composer-border bg-composer px-3.5 py-2.5 text-body text-fg outline-none focus:border-hairline-strong"
        />
        <div className="flex items-center gap-2">
          <Button
            tone="main"
            disabled={saving}
            onClick={() => void commitEdit()}
            className="h-header-button px-3 text-label"
          >
            Save
          </Button>
          <Button
            tone="plain"
            onClick={() => setEditing(false)}
            className="h-header-button px-3 text-label"
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  } else {
    messageBody = (
      <p className="mt-1 select-text whitespace-pre-wrap break-words text-body text-fg-body">
        {item.plainText}
      </p>
    );
  }

  return (
    <article className="group relative -mx-3 mb-1 rounded-row px-3 py-3 transition-colors duration-120 ease-(--ease-out-quick) hover:bg-faint/70">
      <div className="flex items-start gap-3">
        <SenderAvatar
          label={item.fromDisplayName}
          seed={item.fromMri}
          own={item.isSelf}
          size={36}
          className="mt-px"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="select-text truncate text-ui font-medium text-fg">
                {item.fromDisplayName}
              </span>
              {item.editedAt ? (
                <span className="shrink-0 text-row-meta text-muted">edited</span>
              ) : null}
            </div>
            <span className="tabular shrink-0 text-meta text-secondary">{time}</span>
          </div>

          {item.quote !== null ? (
            <div className="my-2 border-l-2 border-hairline-strong pl-3 text-label">
              <div className="font-medium text-fg-read">{item.quote.authorName}</div>
              <div className="truncate text-secondary">{item.quote.content}</div>
            </div>
          ) : null}

          {messageBody}

          {item.attachments.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {item.attachments.map((att) =>
                att.isImage && att.url ? (
                  <img
                    key={att.id}
                    src={att.url}
                    alt={att.name}
                    className="max-h-60 rounded-row border border-hairline-strong"
                  />
                ) : (
                  <span
                    key={att.id}
                    className="inline-flex h-chip items-center gap-1.5 rounded-full bg-soft px-3 text-label text-fg-read"
                  >
                    {att.name}
                  </span>
                ),
              )}
            </div>
          ) : null}

          {item.reactions.length > 0 || isChannel ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {item.reactions.map((reaction) => (
                <button
                  key={reaction.key}
                  type="button"
                  onClick={() => void onToggleReaction(item.id, reaction.key, reaction.selfReacted)}
                  className={`inline-flex h-chip items-center gap-1.5 rounded-full px-2.5 text-label transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${
                    reaction.selfReacted
                      ? "bg-popover-chosen font-medium text-fg ring-1 ring-inset ring-pill-border"
                      : "bg-soft text-fg-read hover:text-fg"
                  }`}
                >
                  <span>{reactionEmoji(reaction.key)}</span>
                  <span className="tabular">{reaction.count}</span>
                </button>
              ))}

              {isChannel ? (
                <button
                  type="button"
                  onClick={() => onOpenThread(item)}
                  className="inline-flex h-chip items-center gap-1.5 rounded-full bg-soft px-3 text-label text-fg-read transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) hover:text-fg active:[scale:var(--motion-press-scale)]"
                >
                  <MessageSquareReplyIcon size={13} strokeWidth={2.2} />
                  {item.replyCount > 0
                    ? `${item.replyCount} ${item.replyCount === 1 ? "reply" : "replies"}`
                    : "Reply in thread"}
                </button>
              ) : null}
            </div>
          ) : null}

          {showSeenState ? (
            <div className="mt-1.5 flex items-center gap-1 text-row-meta text-muted">
              <CheckCheckIcon size={12} strokeWidth={2} />
              <span>{isDirectChat ? "Seen" : `Seen by ${item.readByCount - 1}`}</span>
            </div>
          ) : null}
        </div>
      </div>

      {!item.deleted && !editing ? (
        <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-0.5 rounded-popover border border-popover-border bg-popover p-0.5 opacity-0 shadow-popover transition-opacity duration-120 ease-(--ease-out-quick) group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
          {REACTION_CHOICES.slice(0, 3).map((choice) => {
            const reacted = item.reactions.some((r) => r.key === choice.key && r.selfReacted);
            return (
              <button
                key={choice.key}
                type="button"
                aria-label={`React ${choice.key}`}
                onClick={() => void onToggleReaction(item.id, choice.key, reacted)}
                className="flex size-header-button items-center justify-center rounded-button text-ui transition-colors hover:bg-soft"
              >
                {choice.emoji}
              </button>
            );
          })}
          <IconButton label="Quote reply" size="header" onClick={() => onSetReplyTo(item)}>
            <ReplyIcon size={15} strokeWidth={2.2} />
          </IconButton>
          {item.isSelf ? (
            <>
              <IconButton label="Edit message" size="header" onClick={startEdit}>
                <PencilIcon size={14} strokeWidth={2.2} />
              </IconButton>
              <IconButton
                label="Delete message"
                size="header"
                onClick={() => void onDeleteMessage(item.id)}
              >
                <Trash2Icon size={14} strokeWidth={2.2} />
              </IconButton>
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function ThreadPane({
  conversation,
  messages,
  hasMoreMessages = false,
  loadingOlderMessages = false,
  typingUsers = [],
  threadRoot,
  threadReplies,
  presenceByMri,
  replyTo,
  showSidebarToggle = false,
  onToggleSidebar,
  onOpenPalette,
  onLoadOlderMessages,
  onSetReplyTo,
  onOpenThread,
  onSendMessage,
  onSendAttachment,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onToggleRead,
  onToggleFavorite,
  onToggleSaved,
  onOpenSnooze,
}: ThreadPaneProps) {
  const [membersOpen, setMembersOpen] = useState(false);

  const nowMillis = useNowMillis();
  const messageData = useMemo(() => [...messages], [messages]);
  const latestSelfMessageId = useMemo(() => {
    for (let index = messageData.length - 1; index >= 0; index -= 1) {
      const candidate = messageData[index];
      if (candidate && candidate.isSelf && !candidate.deleted) {
        return candidate.id;
      }
    }
    return null;
  }, [messageData]);
  const typingLabel = formatTypingLabel(typingUsers);
  const isDesktop = typeof window !== "undefined" && window.teamdustDesktop !== undefined;

  if (conversation === null) {
    return (
      <main className="reader-ground relative flex min-w-0 flex-1 flex-col">
        <div className="app-drag flex h-topline shrink-0 items-center justify-end px-actions pt-topline-pad">
          <IconButton label="Command palette" onClick={onOpenPalette}>
            <CommandIcon {...ICON} />
          </IconButton>
        </div>
        <div className="flex flex-1 flex-col justify-center px-reader pb-16">
          <h1 className="text-subject text-fg">All caught up</h1>
          <p className="mt-1 text-body text-secondary">
            Pick a conversation on the left, or press Cmd+K to jump anywhere.
          </p>
        </div>
      </main>
    );
  }

  const otherPresence = conversation.otherMri ? presenceByMri[conversation.otherMri] : undefined;
  let subtitleText = `${conversation.memberCount} members`;
  if (otherPresence !== undefined) {
    subtitleText = otherPresence.statusMessage
      ? `${otherPresence.availability} · ${otherPresence.statusMessage}`
      : otherPresence.availability;
  }

  return (
    <main className="reader-ground relative flex min-w-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="app-drag flex h-topline shrink-0 items-center gap-0.5 px-actions pt-topline-pad">
          {showSidebarToggle && onToggleSidebar ? (
            <div className="mr-2 flex shrink-0 items-center gap-3.5">
              {isDesktop ? (
                <span className="h-3 w-window-buttons shrink-0" aria-hidden="true" />
              ) : null}
              <IconButton label="Show sidebar" onClick={onToggleSidebar}>
                <SidebarToggleGlyph />
              </IconButton>
            </div>
          ) : null}

          <IconButton
            label={conversation.isUnread ? "Mark read" : "Mark unread"}
            onClick={onToggleRead}
          >
            <MailOpenIcon {...ICON} />
          </IconButton>
          <IconButton label="Snooze conversation" onClick={onOpenSnooze}>
            <ClockIcon {...ICON} />
          </IconButton>
          <IconButton
            label={conversation.favorite ? "Unfavorite" : "Favorite"}
            onClick={onToggleFavorite}
          >
            <StarIcon
              {...ICON}
              className={conversation.favorite ? "fill-amber text-amber" : undefined}
            />
          </IconButton>
          <IconButton
            label={conversation.saved ? "Remove from saved" : "Save conversation"}
            active={conversation.saved}
            onClick={onToggleSaved}
          >
            <BookmarkIcon {...ICON} />
          </IconButton>
          <IconButton
            label="Toggle members"
            active={membersOpen}
            onClick={() => setMembersOpen((open) => !open)}
          >
            <UsersIcon {...ICON} />
          </IconButton>

          <span className="flex-1" />

          <IconButton label="Command palette (Cmd+K)" onClick={onOpenPalette}>
            <CommandIcon {...ICON} />
          </IconButton>
        </div>

        <header className="shrink-0 px-reader pt-2 pb-4">
          <div className="border-b border-hairline pb-4">
            <div className="flex items-center gap-2">
              {conversation.kind === "channel" ? (
                <HashIcon size={18} strokeWidth={2.2} className="shrink-0 text-icon" />
              ) : null}
              <h1 className="select-text truncate text-subject text-fg">
                {conversation.teamName
                  ? `${conversation.teamName} / ${conversation.title}`
                  : conversation.title}
              </h1>
            </div>
            <p className="mt-0.5 truncate text-meta text-secondary">{subtitleText}</p>
          </div>
        </header>

        <div className="min-h-0 flex-1 px-reader">
          {messageData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-body text-secondary">
              No messages yet. Start the conversation below.
            </div>
          ) : (
            <LegendList
              key={conversation.id}
              data={messageData}
              keyExtractor={(item) => item.id}
              estimatedItemSize={96}
              extraData={{ nowMillis, latestSelfMessageId }}
              initialScrollAtEnd
              alignItemsAtEnd
              maintainScrollAtEnd
              maintainVisibleContentPosition
              onStartReachedThreshold={0.25}
              onStartReached={() => {
                if (hasMoreMessages && !loadingOlderMessages) {
                  onLoadOlderMessages?.();
                }
              }}
              ListHeaderComponent={
                hasMoreMessages || loadingOlderMessages ? (
                  <div className="py-3 text-center">
                    {loadingOlderMessages ? (
                      <span className="text-row-meta text-muted">Loading earlier messages…</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onLoadOlderMessages?.()}
                        className="text-row-meta text-secondary transition-colors hover:text-fg"
                      >
                        Load earlier messages
                      </button>
                    )}
                  </div>
                ) : null
              }
              style={{ height: "100%" }}
              renderItem={({ item }) => (
                <MessageRow
                  item={item}
                  isChannel={conversation.kind === "channel"}
                  isDirectChat={conversation.kind === "dm"}
                  showSeenState={item.id === latestSelfMessageId && item.readByCount > 1}
                  nowMillis={nowMillis}
                  onSetReplyTo={onSetReplyTo}
                  onOpenThread={onOpenThread}
                  onEditMessage={onEditMessage}
                  onDeleteMessage={onDeleteMessage}
                  onToggleReaction={onToggleReaction}
                />
              )}
            />
          )}
        </div>

        {typingLabel !== null ? (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 px-reader pt-1 text-row-meta text-secondary"
          >
            {typingLabel}
          </div>
        ) : null}

        <MessageComposer
          key={conversation.id}
          placeholder={
            conversation.kind === "channel"
              ? `Start a new post in #${conversation.title}...`
              : `Message ${conversation.title}...`
          }
          members={conversation.members}
          replyTo={replyTo}
          onClearReplyTo={() => onSetReplyTo(null)}
          onSend={(payload) => onSendMessage(payload)}
          onSendAttachment={onSendAttachment}
        />
      </div>

      {threadRoot !== null ? (
        <aside className="flex w-96 shrink-0 flex-col border-l border-hairline bg-ground">
          <div className="flex h-topline shrink-0 items-center justify-between px-5 pt-topline-pad">
            <span className="text-ui font-medium text-fg">Thread</span>
            <IconButton label="Close thread" size="header" onClick={() => onOpenThread(null)}>
              <XIcon {...ICON} />
            </IconButton>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-3">
            {threadReplies.map((reply) => (
              <div key={reply.id} className="border-b border-hairline pb-4 last:border-b-0">
                <div className="flex items-start gap-2.5">
                  <SenderAvatar
                    label={reply.fromDisplayName}
                    seed={reply.fromMri}
                    own={reply.isSelf}
                    size={28}
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-ui font-medium text-fg">
                        {reply.fromDisplayName}
                      </span>
                      <span className="tabular shrink-0 text-row-meta text-secondary">
                        {formatCompactTimestamp(reply.createdAt, nowMillis)}
                      </span>
                    </div>
                    <p className="mt-1 select-text whitespace-pre-wrap text-ui text-fg-body">
                      {reply.plainText}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <MessageComposer
            key={threadRoot.id}
            compact
            placeholder="Reply to thread..."
            members={conversation.members}
            replyTo={null}
            onClearReplyTo={() => {}}
            onSend={(payload) => onSendMessage({ ...payload, rootMessageId: threadRoot.id })}
          />
        </aside>
      ) : null}

      {membersOpen && threadRoot === null ? (
        <aside className="flex w-64 shrink-0 flex-col border-l border-hairline bg-ground">
          <div className="flex h-topline shrink-0 items-center justify-between px-5 pt-topline-pad">
            <span className="text-ui font-medium text-fg">
              Members ({conversation.members.length})
            </span>
            <IconButton label="Close members" size="header" onClick={() => setMembersOpen(false)}>
              <XIcon {...ICON} />
            </IconButton>
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">
            {conversation.members.map((member) => {
              const info = presenceByMri[member.mri];
              return (
                <div key={member.mri} className="flex items-center gap-2.5 rounded-row px-2.5 py-2">
                  <SenderAvatar
                    label={member.displayName}
                    seed={member.mri}
                    size={28}
                    availability={info?.availability}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-row text-fg">{member.displayName}</div>
                    <div className="truncate text-row-meta text-secondary">
                      {info?.availability ?? member.email ?? "Offline"}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      ) : null}
    </main>
  );
}
