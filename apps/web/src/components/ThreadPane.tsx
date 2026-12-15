import { LegendList } from "@legendapp/list/react";
import type { Conversation, Message, MessageMention, PresenceInfo } from "@teamdust/contracts";
import { initialsFromLabel } from "@teamdust/shared/avatarMri";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";
import {
  Bookmark,
  Check,
  Clock,
  Hash,
  MailOpen,
  MessageSquareReply,
  Pencil,
  Reply,
  Star,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

import { useNowMillis } from "../lib/useNow.ts";
import { MessageComposer } from "./MessageComposer.tsx";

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

interface ThreadPaneProps {
  readonly conversation: Conversation | null;
  readonly messages: ReadonlyArray<Message>;
  readonly threadRoot: Message | null;
  readonly threadReplies: ReadonlyArray<Message>;
  readonly presenceByMri: Readonly<Record<string, PresenceInfo>>;
  readonly replyTo: Message | null;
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
    messageBody = (
      <p className="mt-1 text-[13.5px] italic text-[var(--muted)]">This message was deleted.</p>
    );
  } else if (editing) {
    messageBody = (
      <div className="mt-1.5 space-y-2">
        <textarea
          value={editDraft}
          onChange={(event) => setEditDraft(event.target.value)}
          rows={2}
          className="w-full rounded-md border border-[var(--accent)] bg-[var(--composer)] px-2.5 py-1.5 text-[13.5px] text-[var(--fg)] outline-none"
        />
        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => void commitEdit()}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50"
          >
            <Check className="size-3.5" />
            Save
          </button>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="rounded-md px-2.5 py-1 text-[12px] text-[var(--muted)] hover:bg-[var(--soft)]"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  } else {
    messageBody = (
      <p className="mt-0.5 whitespace-pre-wrap break-words text-[14px] leading-[22px] text-[var(--fg-body)]">
        {item.plainText}
      </p>
    );
  }

  return (
    <article className="group relative mb-3 rounded-lg px-3 py-2 transition-colors hover:bg-[var(--faint)]">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--soft)] text-[11px] font-semibold text-[var(--fg-read)]">
          {initialsFromLabel(item.fromDisplayName)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[13.5px] font-semibold text-[var(--fg)]">
              {item.fromDisplayName}
            </span>
            <span className="text-[11.5px] tabular-nums text-[var(--muted)]">{time}</span>
            {item.editedAt ? (
              <span className="text-[11px] text-[var(--muted)]">(edited)</span>
            ) : null}
          </div>

          {item.quote !== null ? (
            <div className="mt-1.5 rounded border-l-2 border-[var(--hairline-strong)] bg-[var(--faint)] px-2.5 py-1 text-[12.5px]">
              <div className="font-medium text-[var(--fg-read)]">{item.quote.authorName}</div>
              <div className="truncate text-[var(--muted)]">{item.quote.content}</div>
            </div>
          ) : null}

          {messageBody}

          {item.attachments.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {item.attachments.map((att) =>
                att.isImage && att.url ? (
                  <img
                    key={att.id}
                    src={att.url}
                    alt={att.name}
                    className="max-h-56 rounded-lg border border-[var(--hairline)]"
                  />
                ) : (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--hairline-strong)] bg-[var(--faint)] px-2.5 py-1 text-[12px] text-[var(--fg-read)]"
                  >
                    {att.name}
                  </span>
                ),
              )}
            </div>
          ) : null}

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {item.reactions.map((reaction) => (
              <button
                key={reaction.key}
                type="button"
                onClick={() => void onToggleReaction(item.id, reaction.key, reaction.selfReacted)}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] transition-colors ${
                  reaction.selfReacted
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)]"
                    : "border-[var(--hairline-strong)] bg-[var(--faint)] text-[var(--secondary)] hover:bg-[var(--soft)]"
                }`}
              >
                <span>{reactionEmoji(reaction.key)}</span>
                <span className="tabular-nums">{reaction.count}</span>
              </button>
            ))}

            {isChannel ? (
              <button
                type="button"
                onClick={() => onOpenThread(item)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
              >
                <MessageSquareReply className="size-3.5" />
                {item.replyCount > 0
                  ? `${item.replyCount} ${item.replyCount === 1 ? "reply" : "replies"}`
                  : "Reply in thread"}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {!item.deleted && !editing ? (
        <div className="pointer-events-none absolute top-1.5 right-2 flex items-center gap-0.5 rounded-md border border-[var(--popover-border)] bg-[var(--popover)] p-0.5 opacity-0 shadow-sm transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
          {REACTION_CHOICES.slice(0, 3).map((choice) => {
            const reacted = item.reactions.some((r) => r.key === choice.key && r.selfReacted);
            return (
              <button
                key={choice.key}
                type="button"
                aria-label={`React ${choice.key}`}
                onClick={() => void onToggleReaction(item.id, choice.key, reacted)}
                className="rounded px-1.5 py-0.5 text-[13px] hover:bg-[var(--soft)]"
              >
                {choice.emoji}
              </button>
            );
          })}
          <button
            type="button"
            aria-label="Quote reply"
            onClick={() => onSetReplyTo(item)}
            className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)] hover:text-[var(--fg)]"
          >
            <Reply className="size-3.5" />
          </button>
          {item.isSelf ? (
            <>
              <button
                type="button"
                aria-label="Edit message"
                onClick={startEdit}
                className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)] hover:text-[var(--fg)]"
              >
                <Pencil className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label="Delete message"
                onClick={() => void onDeleteMessage(item.id)}
                className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)] hover:text-[var(--danger)]"
              >
                <Trash2 className="size-3.5" />
              </button>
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
  threadRoot,
  threadReplies,
  presenceByMri,
  replyTo,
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

  if (conversation === null) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-[var(--ground)] px-6 text-center">
        <p className="text-[15px] font-medium text-[var(--fg)]">No conversation selected</p>
        <p className="mt-1 text-[13px] text-[var(--muted)]">
          Pick a chat or channel on the left, or press Cmd+K to jump anywhere.
        </p>
      </div>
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
    <div className="flex min-w-0 flex-1 overflow-hidden bg-[var(--ground)]">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-[var(--hairline)] px-5 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {conversation.kind === "channel" ? (
                <Hash className="size-4 shrink-0 text-[var(--icon)]" />
              ) : null}
              <h1 className="truncate text-[16px] font-semibold tracking-tight text-[var(--fg)]">
                {conversation.teamName
                  ? `${conversation.teamName} / ${conversation.title}`
                  : conversation.title}
              </h1>
            </div>
            <p className="mt-0.5 truncate text-[12px] text-[var(--muted)]">{subtitleText}</p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={conversation.favorite ? "Unfavorite" : "Favorite"}
              className="rounded-md p-1.5 text-[var(--icon)] transition-colors hover:bg-[var(--soft)] hover:text-[var(--fg)]"
            >
              <Star
                className={`size-4 ${conversation.favorite ? "fill-[var(--amber)] text-[var(--amber)]" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onToggleSaved}
              aria-label={conversation.saved ? "Remove from saved" : "Save conversation"}
              className="rounded-md p-1.5 text-[var(--icon)] transition-colors hover:bg-[var(--soft)] hover:text-[var(--fg)]"
            >
              <Bookmark
                className={`size-4 ${conversation.saved ? "fill-[var(--accent)] text-[var(--accent)]" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onToggleRead}
              aria-label={conversation.isUnread ? "Mark read" : "Mark unread"}
              className="rounded-md p-1.5 text-[var(--icon)] transition-colors hover:bg-[var(--soft)] hover:text-[var(--fg)]"
            >
              <MailOpen className="size-4" />
            </button>
            <button
              type="button"
              onClick={onOpenSnooze}
              aria-label="Snooze conversation"
              className="rounded-md p-1.5 text-[var(--icon)] transition-colors hover:bg-[var(--soft)] hover:text-[var(--fg)]"
            >
              <Clock className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setMembersOpen((open) => !open)}
              aria-label="Toggle members"
              className={`rounded-md p-1.5 transition-colors hover:bg-[var(--soft)] ${
                membersOpen ? "bg-[var(--soft)] text-[var(--fg)]" : "text-[var(--icon)]"
              }`}
            >
              <Users className="size-4" />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 px-5 py-3">
          {messageData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[13px] text-[var(--muted)]">
              No messages yet. Start the conversation below.
            </div>
          ) : (
            <LegendList
              key={conversation.id}
              data={messageData}
              keyExtractor={(item) => item.id}
              estimatedItemSize={88}
              extraData={nowMillis}
              initialScrollAtEnd
              alignItemsAtEnd
              maintainScrollAtEnd
              style={{ height: "100%" }}
              renderItem={({ item }) => (
                <MessageRow
                  item={item}
                  isChannel={conversation.kind === "channel"}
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
        <aside className="flex w-96 shrink-0 flex-col border-l border-[var(--hairline)] bg-[var(--faint)]">
          <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-3">
            <span className="text-[14px] font-semibold text-[var(--fg)]">Thread</span>
            <button
              type="button"
              onClick={() => onOpenThread(null)}
              aria-label="Close thread"
              className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)]"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {threadReplies.map((reply) => (
              <div
                key={reply.id}
                className="rounded-lg border border-[var(--hairline)] bg-[var(--ground)] p-3"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[var(--fg)]">
                    {reply.fromDisplayName}
                  </span>
                  <span className="text-[11px] text-[var(--muted)]">
                    {formatCompactTimestamp(reply.createdAt, nowMillis)}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-[13.5px] text-[var(--fg-body)]">
                  {reply.plainText}
                </p>
              </div>
            ))}
          </div>
          <MessageComposer
            key={threadRoot.id}
            placeholder="Reply to thread..."
            members={conversation.members}
            replyTo={null}
            onClearReplyTo={() => {}}
            onSend={(payload) => onSendMessage({ ...payload, rootMessageId: threadRoot.id })}
          />
        </aside>
      ) : null}

      {membersOpen && threadRoot === null ? (
        <aside className="flex w-64 shrink-0 flex-col border-l border-[var(--hairline)] bg-[var(--faint)]">
          <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-3">
            <span className="text-[13.5px] font-semibold text-[var(--fg)]">
              Members ({conversation.members.length})
            </span>
            <button
              type="button"
              onClick={() => setMembersOpen(false)}
              aria-label="Close members"
              className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)]"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
            {conversation.members.map((member) => {
              const p = presenceByMri[member.mri];
              return (
                <div key={member.mri} className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
                  <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--soft)] text-[10.5px] font-semibold text-[var(--fg-read)]">
                    {initialsFromLabel(member.displayName)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[var(--fg)]">
                      {member.displayName}
                    </div>
                    <div className="truncate text-[11px] text-[var(--muted)]">
                      {p?.availability ?? member.email ?? member.role}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      ) : null}
    </div>
  );
}
