import { LegendList } from "@legendapp/list/react";
import type {
  Conversation,
  Message,
  MessageAttachment,
  MessageMention,
  PresenceInfo,
} from "@teamdust/contracts";
import { formatFileSize } from "@teamdust/shared/messageFormat";
import { QUICK_REACTIONS, reactionKeyToEmoji } from "@teamdust/shared/reactions";
import {
  sanitizeExternalUrl,
  sanitizeImageUrl,
  urlMatchesHost,
} from "@teamdust/shared/richMessage";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";
import {
  BookmarkIcon,
  CheckCheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  CommandIcon,
  DownloadIcon,
  ExternalLinkIcon,
  ForwardIcon,
  HashIcon,
  MailOpenIcon,
  MessageSquareReplyIcon,
  PencilIcon,
  PinIcon,
  ReplyIcon,
  SmilePlusIcon,
  StarIcon,
  Trash2Icon,
  UploadIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { buildDraftKey } from "../lib/drafts.ts";
import { openExternalLink } from "../lib/external.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { AdaptiveCardView } from "./AdaptiveCardView.tsx";
import { EmojiPickerPopover } from "./EmojiPickerPopover.tsx";
import { type EnlargedImage, ImageViewer } from "./ImageViewer.tsx";
import { MessageComposer, type MessageComposerHandle } from "./MessageComposer.tsx";
import { RichMessageBody } from "./RichMessageBody.tsx";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, MARKER_ICON, SidebarToggleGlyph } from "./ui/icons.tsx";

function fileExtensionLabel(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0 || dot === fileName.length - 1) return "FILE";
  return fileName.slice(dot + 1, dot + 6).toUpperCase();
}

function attachmentSourceLabel(url: string): string | null {
  if (urlMatchesHost(url, "sharepoint.com")) return "SharePoint";
  if (urlMatchesHost(url, "onedrive.live.com") || urlMatchesHost(url, "1drv.ms")) return "OneDrive";
  return null;
}

function openOrDownloadAttachment(attachment: MessageAttachment): void {
  const safeExternal = sanitizeExternalUrl(attachment.url);
  if (safeExternal !== null) {
    void openExternalLink(safeExternal);
    return;
  }
  if (attachment.url.startsWith("data:") && !attachment.url.startsWith("data:text/html")) {
    const anchor = document.createElement("a");
    anchor.href = attachment.url;
    anchor.download = attachment.name || "attachment";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
}

function AttachmentList({
  attachments,
  onOpenImage,
}: {
  readonly attachments: ReadonlyArray<MessageAttachment>;
  readonly onOpenImage: (image: EnlargedImage) => void;
}) {
  if (attachments.length === 0) return null;

  return (
    <div className="mt-2.5 flex flex-wrap gap-2.5">
      {attachments.map((att) => {
        const safeImageSrc = att.isImage ? sanitizeImageUrl(att.url) : null;
        if (safeImageSrc !== null) {
          return (
            <button
              key={att.id}
              type="button"
              aria-label={`View attachment ${att.name}`}
              onClick={() => onOpenImage({ src: safeImageSrc, alt: att.name, name: att.name })}
              className="block max-w-full cursor-zoom-in overflow-hidden rounded-row border border-hairline-strong bg-soft text-left transition-colors hover:border-accent/60"
            >
              <img
                src={safeImageSrc}
                alt={att.name}
                className="max-h-60 max-w-full object-contain"
              />
            </button>
          );
        }

        const ext = fileExtensionLabel(att.name);
        const source = attachmentSourceLabel(att.url);
        const sizeText = formatFileSize(att.sizeBytes);
        const metaParts = [source, sizeText].filter((part): part is string =>
          Boolean(part && part.length > 0),
        );
        const canOpen =
          sanitizeExternalUrl(att.url) !== null ||
          (att.url.startsWith("data:") && !att.url.startsWith("data:text/html"));

        return (
          <button
            key={att.id}
            type="button"
            disabled={!canOpen}
            data-file-attachment={att.id}
            onClick={() => openOrDownloadAttachment(att)}
            className={`flex max-w-sm items-center gap-3 rounded-row border border-hairline bg-soft px-3 py-2 text-left transition-colors ${
              canOpen
                ? "cursor-pointer hover:border-hairline-strong hover:bg-open"
                : "cursor-default opacity-80"
            }`}
          >
            <span className="flex h-7 shrink-0 items-center rounded-clip bg-chip px-2 text-type-label text-fg-read">
              {ext}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-label font-medium text-fg">{att.name}</span>
              {metaParts.length > 0 ? (
                <span className="tabular block truncate text-row-meta text-secondary">
                  {metaParts.join(" · ")}
                </span>
              ) : null}
            </span>
            {canOpen ? (
              <span className="shrink-0 text-icon">
                {source ? (
                  <ExternalLinkIcon size={14} strokeWidth={2.2} />
                ) : (
                  <DownloadIcon size={14} strokeWidth={2.2} />
                )}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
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
  readonly tenantId: string | null;
  readonly selfMri: string | null;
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
  readonly onOpenForward: (message: Message) => void;
  readonly onSendMessage: (payload: {
    readonly html: string;
    readonly mentions: ReadonlyArray<MessageMention>;
    readonly subject?: string | undefined;
    readonly rootMessageId?: string | undefined;
  }) => Promise<boolean>;
  readonly onSendAttachment: (file: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly dataBase64: string;
    readonly caption?: string | undefined;
    readonly rootMessageId?: string | undefined;
  }) => Promise<boolean>;
  readonly onEditMessage: (messageId: string, content: string) => Promise<boolean>;
  readonly onDeleteMessage: (messageId: string) => Promise<void>;
  readonly onToggleReaction: (
    messageId: string,
    reactionKey: string,
    currentlyReacted: boolean,
  ) => Promise<void>;
  readonly onTogglePin: (messageId: string, pinned: boolean) => Promise<void>;
  readonly onToggleBookmark: (messageId: string, bookmarked: boolean) => Promise<void>;
  readonly onToggleRead: () => void;
  readonly onToggleFavorite: () => void;
  readonly onToggleSaved: () => void;
  readonly onOpenSnooze: () => void;
}

interface MessageRowProps {
  readonly item: Message;
  readonly selfMri: string | null;
  readonly isChannel: boolean;
  readonly isDirectChat: boolean;
  readonly showSeenState: boolean;
  readonly nowMillis: number;
  readonly onOpenImage: (image: EnlargedImage) => void;
  readonly onSetReplyTo: (message: Message) => void;
  readonly onOpenThread: (message: Message) => void;
  readonly onOpenForward: (message: Message) => void;
  readonly onEditMessage: (messageId: string, content: string) => Promise<boolean>;
  readonly onDeleteMessage: (messageId: string) => Promise<void>;
  readonly onToggleReaction: (
    messageId: string,
    reactionKey: string,
    currentlyReacted: boolean,
  ) => Promise<void>;
  readonly onTogglePin: (messageId: string, pinned: boolean) => Promise<void>;
  readonly onToggleBookmark: (messageId: string, bookmarked: boolean) => Promise<void>;
}

function MessageRow({
  item,
  selfMri,
  isChannel,
  isDirectChat,
  showSeenState,
  nowMillis,
  onOpenImage,
  onSetReplyTo,
  onOpenThread,
  onOpenForward,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onTogglePin,
  onToggleBookmark,
}: MessageRowProps) {
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  const reactedKeys = useMemo(
    () => new Set(item.reactions.filter((r) => r.selfReacted).map((r) => r.key)),
    [item.reactions],
  );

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
    const hideRedundantFilenameBody =
      item.contentHtml.trim().length === 0 &&
      item.attachments.length > 0 &&
      item.attachments.some((att) => att.name === item.plainText);
    messageBody = (
      <>
        {item.subject ? (
          <h3 className="mt-1 select-text text-ui font-semibold text-fg">{item.subject}</h3>
        ) : null}
        {hideRedundantFilenameBody ? null : (
          <RichMessageBody
            contentHtml={item.contentHtml}
            plainText={item.plainText}
            mentions={item.mentions}
            selfMri={selfMri}
            onOpenImage={onOpenImage}
          />
        )}
        <AdaptiveCardView cards={item.cards} onOpenImage={onOpenImage} />
      </>
    );
  }

  return (
    <article
      data-message-id={item.id}
      className="group relative -mx-3 mb-1 rounded-row px-3 py-3 transition-colors duration-120 ease-(--ease-out-quick) hover:bg-faint/70"
    >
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
              {item.pinned ? (
                <span
                  data-pinned-badge={item.id}
                  className="inline-flex shrink-0 items-center gap-1 text-row-meta text-accent"
                >
                  <PinIcon size={11} strokeWidth={2.2} />
                  Pinned
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {item.bookmarked ? (
                <BookmarkIcon
                  {...MARKER_ICON}
                  aria-label="Bookmarked message"
                  data-bookmark-badge={item.id}
                  className="shrink-0 fill-amber text-amber"
                />
              ) : null}
              <span className="tabular text-meta text-secondary">{time}</span>
            </div>
          </div>

          {item.quote !== null ? (
            <div className="my-2 border-l-2 border-hairline-strong pl-3 text-label">
              <div className="font-medium text-fg-read">{item.quote.authorName}</div>
              <div className="truncate text-secondary">{item.quote.content}</div>
            </div>
          ) : null}

          {messageBody}

          {item.deleted ? null : (
            <AttachmentList attachments={item.attachments} onOpenImage={onOpenImage} />
          )}

          {!item.deleted && (item.reactions.length > 0 || isChannel) ? (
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
                  <span>{reactionKeyToEmoji(reaction.key)}</span>
                  <span className="tabular">{reaction.count}</span>
                </button>
              ))}

              {item.reactions.length > 0 ? (
                <button
                  type="button"
                  aria-label="Add reaction"
                  onClick={() => setEmojiPickerOpen((open) => !open)}
                  className="inline-flex h-chip items-center justify-center rounded-full bg-soft px-2 text-icon transition-colors hover:text-fg"
                >
                  <SmilePlusIcon size={14} strokeWidth={2.1} />
                </button>
              ) : null}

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
        <div
          className={`absolute top-2 right-2 flex items-center gap-0.5 rounded-popover border border-popover-border bg-popover p-0.5 shadow-popover transition-opacity duration-120 ease-(--ease-out-quick) ${
            emojiPickerOpen
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
          }`}
        >
          {QUICK_REACTIONS.slice(0, 3).map((choice) => {
            const reacted = reactedKeys.has(choice.key);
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
          <IconButton
            label="More reactions"
            size="header"
            active={emojiPickerOpen}
            onClick={() => setEmojiPickerOpen((open) => !open)}
          >
            <SmilePlusIcon size={15} strokeWidth={2.2} />
          </IconButton>
          <IconButton label="Quote reply" size="header" onClick={() => onSetReplyTo(item)}>
            <ReplyIcon size={15} strokeWidth={2.2} />
          </IconButton>
          <IconButton label="Forward message" size="header" onClick={() => onOpenForward(item)}>
            <ForwardIcon size={15} strokeWidth={2.2} />
          </IconButton>
          <IconButton
            label={item.pinned ? "Unpin message" : "Pin message"}
            size="header"
            active={item.pinned}
            onClick={() => void onTogglePin(item.id, !item.pinned)}
          >
            <PinIcon size={14} strokeWidth={2.2} />
          </IconButton>
          <IconButton
            label={item.bookmarked ? "Remove bookmark" : "Bookmark message"}
            size="header"
            active={item.bookmarked}
            onClick={() => void onToggleBookmark(item.id, !item.bookmarked)}
          >
            <BookmarkIcon
              size={14}
              strokeWidth={2.2}
              className={item.bookmarked ? "fill-amber text-amber" : undefined}
            />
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

          <EmojiPickerPopover
            open={emojiPickerOpen}
            reactedKeys={reactedKeys}
            onSelect={(key) => void onToggleReaction(item.id, key, reactedKeys.has(key))}
            onClose={() => setEmojiPickerOpen(false)}
          />
        </div>
      ) : null}
    </article>
  );
}

export function ThreadPane({
  tenantId,
  selfMri,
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
  onOpenForward,
  onSendMessage,
  onSendAttachment,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onTogglePin,
  onToggleBookmark,
  onToggleRead,
  onToggleFavorite,
  onToggleSaved,
  onOpenSnooze,
}: ThreadPaneProps) {
  const [membersOpen, setMembersOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [enlargedImage, setEnlargedImage] = useState<EnlargedImage | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const composerRef = useRef<MessageComposerHandle>(null);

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
  const pinnedMessages = useMemo(() => messages.filter((m) => m.pinned && !m.deleted), [messages]);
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

  const handleDragEnter = (event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      composerRef.current?.addFiles(files);
    }
  };

  const mainDraftKey = buildDraftKey(tenantId ?? "default", conversation.id);

  return (
    <main
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="reader-ground relative flex min-w-0 flex-1 overflow-hidden"
    >
      {isDraggingFiles ? (
        <div
          data-drop-overlay=""
          className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-scrim p-8"
        >
          <div className="flex flex-col items-center gap-2 rounded-composer border border-dashed border-accent bg-composer/95 px-10 py-8 text-center shadow-composer">
            <span className="flex size-10 items-center justify-center rounded-full bg-soft text-accent">
              <UploadIcon size={18} strokeWidth={2.2} />
            </span>
            <p className="text-ui font-medium text-fg">
              Drop files to attach to {conversation.title}
            </p>
            <p className="text-label text-secondary">Images and documents up to 25 MB</p>
          </div>
        </div>
      ) : null}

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

        {pinnedMessages.length > 0 ? (
          <div
            data-pinned-bar=""
            className="mx-reader mb-2 shrink-0 rounded-row border border-hairline bg-faint/80 px-3.5 py-2"
          >
            <button
              type="button"
              aria-expanded={pinnedOpen}
              onClick={() => setPinnedOpen((open) => !open)}
              className="flex w-full items-center gap-2 text-left text-label"
            >
              <PinIcon size={13} strokeWidth={2.2} className="shrink-0 text-accent" />
              <span className="shrink-0 font-medium text-fg">
                {pinnedMessages.length} {pinnedMessages.length === 1 ? "pinned" : "pinned"}
              </span>
              <span className="min-w-0 flex-1 truncate text-secondary">
                {pinnedMessages[pinnedMessages.length - 1]?.subject ??
                  pinnedMessages[pinnedMessages.length - 1]?.plainText}
              </span>
              {pinnedOpen ? (
                <ChevronUpIcon size={14} strokeWidth={2.2} className="shrink-0 text-secondary" />
              ) : (
                <ChevronDownIcon size={14} strokeWidth={2.2} className="shrink-0 text-secondary" />
              )}
            </button>
            {pinnedOpen ? (
              <div className="mt-2 space-y-1.5 border-t border-hairline pt-2">
                {pinnedMessages.map((pinned) => (
                  <div
                    key={pinned.id}
                    className="flex items-start justify-between gap-2 text-label"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-fg">{pinned.fromDisplayName}</span>
                      <span className="mx-1.5 text-muted">·</span>
                      <span className="text-fg-read">
                        {pinned.subject
                          ? `${pinned.subject}: ${pinned.plainText}`
                          : pinned.plainText}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onTogglePin(pinned.id, false)}
                      className="shrink-0 text-row-meta text-secondary hover:text-fg"
                    >
                      Unpin
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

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
              extraData={{ nowMillis, selfMri, latestSelfMessageId }}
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
                  selfMri={selfMri}
                  isChannel={conversation.kind === "channel"}
                  isDirectChat={conversation.kind === "dm"}
                  showSeenState={item.id === latestSelfMessageId && item.readByCount > 1}
                  nowMillis={nowMillis}
                  onOpenImage={setEnlargedImage}
                  onSetReplyTo={onSetReplyTo}
                  onOpenThread={onOpenThread}
                  onOpenForward={onOpenForward}
                  onEditMessage={onEditMessage}
                  onDeleteMessage={onDeleteMessage}
                  onToggleReaction={onToggleReaction}
                  onTogglePin={onTogglePin}
                  onToggleBookmark={onToggleBookmark}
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
          ref={composerRef}
          key={mainDraftKey}
          draftKey={mainDraftKey}
          allowSubject={conversation.kind === "channel"}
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
                    {reply.subject ? (
                      <div className="mt-1 select-text text-ui font-semibold text-fg">
                        {reply.subject}
                      </div>
                    ) : null}
                    <RichMessageBody
                      contentHtml={reply.contentHtml}
                      plainText={reply.plainText}
                      mentions={reply.mentions}
                      selfMri={selfMri}
                      compact
                      onOpenImage={setEnlargedImage}
                    />
                    <AdaptiveCardView cards={reply.cards} onOpenImage={setEnlargedImage} />
                    <AttachmentList
                      attachments={reply.attachments}
                      onOpenImage={setEnlargedImage}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <MessageComposer
            key={buildDraftKey(tenantId ?? "default", conversation.id, threadRoot.id)}
            draftKey={buildDraftKey(tenantId ?? "default", conversation.id, threadRoot.id)}
            compact
            placeholder="Reply to thread..."
            members={conversation.members}
            replyTo={null}
            onClearReplyTo={() => {}}
            onSend={(payload) => onSendMessage({ ...payload, rootMessageId: threadRoot.id })}
            onSendAttachment={(file) => onSendAttachment({ ...file, rootMessageId: threadRoot.id })}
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

      <ImageViewer image={enlargedImage} onClose={() => setEnlargedImage(null)} />
    </main>
  );
}
