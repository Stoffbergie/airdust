import {
  AlertTriangleIcon,
  BookmarkIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  ForwardIcon,
  MessageSquareReplyIcon,
  PencilIcon,
  PinIcon,
  ReplyIcon,
  RotateCcwIcon,
  SmilePlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { Message, MessageAttachment, ReadReceiptReader } from "@teamdust/contracts";
import { formatFileSize } from "@teamdust/shared/messageFormat";
import { QUICK_REACTIONS, reactionKeyToEmoji } from "@teamdust/shared/reactions";
import {
  sanitizeExternalUrl,
  sanitizeImageUrl,
  urlMatchesHost,
} from "@teamdust/shared/richMessage";

import { formatClock, formatExact, formatShortClock } from "../lib/dayWords.ts";
import { openExternalLink } from "../lib/external.ts";
import { AdaptiveCardView } from "./AdaptiveCardView.tsx";
import { EmojiPickerPopover } from "./EmojiPickerPopover.tsx";
import type { EnlargedImage } from "./ImageViewer.tsx";
import { RichMessageBody } from "./RichMessageBody.tsx";
import { SeenByPopover } from "./SeenByPopover.tsx";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { MARKER_ICON, SMALL_ICON } from "./ui/icons.tsx";

const QUICK_REACTION_COUNT = 3;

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

export function AttachmentList({
  attachments,
  onOpenImage,
  onHoverLink,
}: {
  readonly attachments: ReadonlyArray<MessageAttachment>;
  readonly onOpenImage: (image: EnlargedImage) => void;
  readonly onHoverLink?: ((href: string | null) => void) | undefined;
}) {
  if (attachments.length === 0) return null;

  const imageItems: Array<{ readonly att: MessageAttachment; readonly safeSrc: string }> = [];
  const fileItems: Array<MessageAttachment> = [];
  for (const att of attachments) {
    const safeSrc = att.isImage ? sanitizeImageUrl(att.url) : null;
    if (safeSrc !== null) imageItems.push({ att, safeSrc });
    else fileItems.push(att);
  }

  let imageGridClass = "flex flex-wrap gap-2";
  if (imageItems.length === 2) {
    imageGridClass = "grid max-w-2xl grid-cols-2 gap-2";
  } else if (imageItems.length >= 3) {
    imageGridClass = "grid max-w-2xl grid-cols-2 gap-2 sm:grid-cols-3";
  }

  return (
    <div className="mt-2 space-y-2 pb-1">
      {imageItems.length > 0 ? (
        <div className={imageGridClass}>
          {imageItems.map(({ att, safeSrc }) => {
            let imgClass = "max-h-80 max-w-full object-contain";
            if (imageItems.length === 2) imgClass = "h-56 w-full object-cover";
            else if (imageItems.length >= 3) imgClass = "aspect-4/3 w-full object-cover";
            return (
              <button
                key={att.id}
                type="button"
                aria-label={`View attachment ${att.name}`}
                onClick={() => onOpenImage({ src: safeSrc, alt: att.name, name: att.name })}
                className="block max-w-full cursor-zoom-in overflow-hidden rounded-row border border-hairline-strong bg-soft text-left transition-colors hover:border-fg"
              >
                <img src={safeSrc} alt={att.name} loading="lazy" className={imgClass} />
              </button>
            );
          })}
        </div>
      ) : null}

      {fileItems.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {fileItems.map((att) => {
            const ext = fileExtensionLabel(att.name);
            const source = attachmentSourceLabel(att.url);
            const sizeText = formatFileSize(att.sizeBytes);
            const metaParts = [source, sizeText].filter((part): part is string =>
              Boolean(part && part.length > 0),
            );
            const safeExternal = sanitizeExternalUrl(att.url);
            const canOpen =
              safeExternal !== null ||
              (att.url.startsWith("data:") && !att.url.startsWith("data:text/html"));

            return (
              <button
                key={att.id}
                type="button"
                disabled={!canOpen}
                data-file-attachment={att.id}
                onMouseEnter={() => {
                  if (safeExternal !== null) onHoverLink?.(safeExternal);
                }}
                onMouseLeave={() => {
                  if (safeExternal !== null) onHoverLink?.(null);
                }}
                onFocus={() => {
                  if (safeExternal !== null) onHoverLink?.(safeExternal);
                }}
                onBlur={() => {
                  if (safeExternal !== null) onHoverLink?.(null);
                }}
                onClick={() => openOrDownloadAttachment(att)}
                className={`flex max-w-sm items-center gap-3 rounded-row border border-hairline bg-soft px-3 py-2 text-left transition-colors ${
                  canOpen
                    ? "cursor-pointer hover:border-hairline-strong hover:bg-open"
                    : "cursor-default opacity-80"
                }`}
              >
                <span className="flex h-7 shrink-0 items-center rounded-clip bg-chip px-2 text-meta font-medium text-fg-read">
                  {ext}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-label font-medium text-fg">{att.name}</span>
                  {metaParts.length > 0 ? (
                    <span className="block truncate text-meta text-secondary tabular">
                      {metaParts.join(" · ")}
                    </span>
                  ) : null}
                </span>
                {canOpen ? (
                  <span className="shrink-0 text-icon">
                    {source ? (
                      <ExternalLinkIcon {...SMALL_ICON} />
                    ) : (
                      <DownloadIcon {...SMALL_ICON} />
                    )}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export type PendingMessageStatus = "sending" | "uncertain" | "failed";

export interface DisplayMessage extends Message {
  readonly pendingStatus?: PendingMessageStatus | undefined;
  readonly pendingError?: string | null | undefined;
}

export function PendingMessageBanner({
  item,
  compact = false,
  onRetry,
  onDismiss,
}: {
  readonly item: DisplayMessage;
  readonly compact?: boolean;
  readonly onRetry: (clientMessageId: string) => void;
  readonly onDismiss: (clientMessageId: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (
    item.clientMessageId === undefined ||
    item.clientMessageId === null ||
    (item.pendingStatus !== "uncertain" && item.pendingStatus !== "failed")
  ) {
    return null;
  }

  const clientMessageId = item.clientMessageId;
  const padding = compact ? "px-2.5 py-1.5" : "max-w-[72ch] px-3 py-1.5";
  const buttonPadding = compact ? "px-1.5 py-0.5" : "px-2 py-0.5";

  if (item.pendingStatus === "uncertain") {
    return (
      <div
        className={`mt-2 flex flex-wrap items-center gap-2 rounded-row border border-amber/35 bg-amber/10 text-label text-fg ${padding}`}
      >
        <AlertTriangleIcon {...SMALL_ICON} className="shrink-0 text-amber" />
        <span className="min-w-0 flex-1">
          Delivery uncertain{item.pendingError ? `: ${item.pendingError}` : "."}
        </span>
        <button
          type="button"
          onClick={() => onRetry(clientMessageId)}
          className={`inline-flex items-center gap-1 rounded-clip text-meta font-medium text-fg transition-colors hover:bg-soft ${buttonPadding}`}
        >
          <RotateCcwIcon size={12} strokeWidth={2.2} />
          Retry
        </button>
        <button
          type="button"
          onClick={() => onDismiss(clientMessageId)}
          className={`rounded-clip text-meta text-secondary transition-colors hover:bg-soft hover:text-fg ${buttonPadding}`}
        >
          Dismiss
        </button>
      </div>
    );
  }

  const textToCopy = item.subject ? `${item.subject}\n${item.plainText}` : item.plainText;

  return (
    <div
      role="alert"
      className={`mt-2 flex flex-wrap items-center gap-2 rounded-row border border-danger/30 bg-danger/10 text-label text-fg ${padding}`}
    >
      <AlertTriangleIcon {...SMALL_ICON} className="shrink-0 text-danger" />
      <span className="min-w-0 flex-1">
        Not sent{item.pendingError ? `: ${item.pendingError}` : "."}
      </span>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(textToCopy).then(
            () => {
              setCopied(true);
              if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current);
              }
              copyTimerRef.current = window.setTimeout(() => {
                copyTimerRef.current = null;
                setCopied(false);
              }, 1800);
            },
            () => undefined,
          );
        }}
        className={`inline-flex items-center gap-1 rounded-clip text-meta font-medium text-fg transition-colors hover:bg-soft ${buttonPadding}`}
      >
        {copied ? (
          <CheckIcon size={12} strokeWidth={2.2} />
        ) : (
          <CopyIcon size={12} strokeWidth={2.2} />
        )}
        {copied ? "Copied" : "Copy"}
      </button>
      <button
        type="button"
        onClick={() => onDismiss(clientMessageId)}
        className={`rounded-clip text-meta text-secondary transition-colors hover:bg-soft hover:text-fg ${buttonPadding}`}
      >
        Dismiss
      </button>
    </div>
  );
}

export interface MessageRowProps {
  readonly item: DisplayMessage;
  readonly selfMri: string | null;
  readonly startsGroup: boolean;
  readonly dayLine: string | null;
  readonly unreadDivider?: boolean | undefined;
  readonly highlighted?: boolean | undefined;
  readonly highlightQuery?: string | undefined;
  readonly editing?: boolean | undefined;
  readonly isChannel: boolean;
  readonly isDirectChat: boolean;
  readonly showSeenState: boolean;
  readonly seenByReaders?: ReadonlyArray<ReadReceiptReader> | undefined;
  readonly nowMillis: number;
  readonly onOpenImage: (image: EnlargedImage) => void;
  readonly onHoverLink?: ((href: string | null) => void) | undefined;
  readonly onJumpToMessage?: ((messageId: string) => void) | undefined;
  readonly onOpenSenderCard?:
    | ((anchor: {
        readonly mri: string;
        readonly displayName: string;
        readonly isSelf: boolean;
        readonly x: number;
        readonly y: number;
      }) => void)
    | undefined;
  readonly onStartEdit?: ((messageId: string) => void) | undefined;
  readonly onEndEdit?: ((refocusComposer: boolean) => void) | undefined;
  readonly onSetReplyTo: (message: Message) => void;
  readonly onOpenThread: (message: Message) => void;
  readonly onOpenForward: (message: Message) => void;
  readonly onRetryPendingMessage: (clientMessageId: string) => void;
  readonly onDismissPendingMessage: (clientMessageId: string) => void;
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

function InlineMessageEditor({
  initialText,
  onSave,
  onCancel,
}: {
  readonly initialText: string;
  readonly onSave: (text: string) => Promise<boolean>;
  readonly onCancel: () => void;
}) {
  const [editDraft, setEditDraft] = useState(initialText);
  const [saving, setSaving] = useState(false);
  const [editFailed, setEditFailed] = useState(false);

  const commit = async () => {
    const trimmed = editDraft.trim();
    if (trimmed.length === 0 || saving) return;
    setSaving(true);
    const saved = await onSave(trimmed);
    setSaving(false);
    if (!saved) setEditFailed(true);
  };

  return (
    <div className="max-w-[72ch] pt-1 pb-1.5">
      <textarea
        autoFocus
        aria-label="Edit message"
        value={editDraft}
        rows={Math.min(8, Math.max(2, editDraft.split("\n").length))}
        onChange={(event) => setEditDraft(event.target.value)}
        onFocus={(event) => {
          const end = event.target.value.length;
          event.target.setSelectionRange(end, end);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void commit();
          }
        }}
        className="block w-full resize-none rounded-field border border-hairline-strong bg-field px-3 py-2 text-body text-fg transition-colors duration-120 outline-none select-text focus:border-muted"
      />
      <div className="mt-2 flex items-center gap-1.5">
        <Button
          tone="main"
          size="small"
          disabled={saving || editDraft.trim().length === 0}
          onClick={() => void commit()}
        >
          Save
        </Button>
        <Button tone="plain" size="small" onClick={onCancel}>
          Cancel
        </Button>
        {editFailed ? (
          <span role="alert" className="pl-1 text-label text-danger">
            Couldn’t save the edit. Try again.
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function MessageRow({
  item,
  selfMri,
  startsGroup,
  dayLine,
  unreadDivider = false,
  highlighted = false,
  highlightQuery,
  editing: controlledEditing,
  isChannel,
  isDirectChat,
  showSeenState,
  seenByReaders,
  nowMillis,
  onOpenImage,
  onHoverLink,
  onJumpToMessage,
  onOpenSenderCard,
  onStartEdit,
  onEndEdit,
  onSetReplyTo,
  onOpenThread,
  onOpenForward,
  onRetryPendingMessage,
  onDismissPendingMessage,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onTogglePin,
  onToggleBookmark,
}: MessageRowProps) {
  const [localEditing, setLocalEditing] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [focusDeleteTrigger, setFocusDeleteTrigger] = useState(false);

  const editing = controlledEditing ?? localEditing;

  const reactedKeys = useMemo(
    () => new Set(item.reactions.filter((reaction) => reaction.selfReacted).map((r) => r.key)),
    [item.reactions],
  );

  const startEdit = () => {
    if (onStartEdit) onStartEdit(item.id);
    else setLocalEditing(true);
  };

  const cancelEdit = (refocusComposer: boolean) => {
    if (onEndEdit) onEndEdit(refocusComposer);
    else setLocalEditing(false);
  };

  const handleSaveEdit = async (trimmed: string): Promise<boolean> => {
    const saved = await onEditMessage(item.id, trimmed);
    if (saved) cancelEdit(true);
    return saved;
  };

  const triggerSenderCard = (event: React.MouseEvent<HTMLElement>) => {
    if (!onOpenSenderCard) return;
    const rect = event.currentTarget.getBoundingClientRect();
    onOpenSenderCard({
      mri: item.fromMri,
      displayName: item.fromDisplayName,
      isSelf: item.isSelf,
      x: rect.left,
      y: rect.bottom,
    });
  };

  const disarmDelete = (refocus: boolean) => {
    setFocusDeleteTrigger(refocus);
    setDeleteArmed(false);
  };

  const settleToolbar = () => {
    disarmDelete(false);
  };

  const isPending = item.pendingStatus !== undefined;
  const hasThread = isChannel && !isPending && item.replyCount > 0;
  const toolbarPinned = emojiPickerOpen || deleteArmed;

  const statusMarkers =
    item.pinned || item.bookmarked || item.pendingStatus === "sending" ? (
      <>
        {item.pendingStatus === "sending" ? (
          <span className="shrink-0 text-meta text-muted">Sending…</span>
        ) : null}
        {item.pinned ? (
          <span
            data-pinned-badge={item.id}
            className="inline-flex shrink-0 items-center gap-1 text-meta text-secondary"
          >
            <PinIcon size={11} strokeWidth={2.2} aria-hidden="true" />
            Pinned
          </span>
        ) : null}
        {item.bookmarked ? (
          <BookmarkIcon
            {...MARKER_ICON}
            aria-label="Bookmarked message"
            data-bookmark-badge={item.id}
            className="shrink-0 self-center fill-amber text-amber"
          />
        ) : null}
      </>
    ) : null;

  let headerRow: React.ReactNode = null;
  if (startsGroup) {
    headerRow = (
      <div className="flex items-baseline gap-2">
        {onOpenSenderCard ? (
          <button
            type="button"
            onClick={triggerSenderCard}
            className="truncate rounded-clip text-left text-ui font-semibold text-fg transition-colors select-text hover:underline"
          >
            {item.fromDisplayName}
          </button>
        ) : (
          <span className="truncate text-ui font-semibold text-fg select-text">
            {item.fromDisplayName}
          </span>
        )}
        <time
          dateTime={item.createdAt}
          title={formatExact(item.createdAt)}
          className="shrink-0 text-meta text-secondary tabular"
        >
          {formatClock(item.createdAt)}
        </time>
        {statusMarkers}
      </div>
    );
  } else if (statusMarkers !== null) {
    headerRow = <div className="mb-0.5 flex items-center gap-1.5">{statusMarkers}</div>;
  }

  let messageBody: React.ReactNode;
  if (item.deleted) {
    messageBody = <p className="text-body text-muted">This message was deleted.</p>;
  } else if (editing) {
    messageBody = (
      <InlineMessageEditor
        key={item.id}
        initialText={item.plainText}
        onSave={handleSaveEdit}
        onCancel={() => cancelEdit(true)}
      />
    );
  } else {
    const hideRedundantFilenameBody =
      item.contentHtml.trim().length === 0 &&
      item.attachments.length > 0 &&
      item.attachments.some((att) => att.name === item.plainText);
    messageBody = (
      <div className="max-w-[72ch]">
        {item.subject ? (
          <h3 className="mt-0.5 text-ui font-semibold text-fg select-text">{item.subject}</h3>
        ) : null}
        {hideRedundantFilenameBody ? null : (
          <RichMessageBody
            contentHtml={item.contentHtml}
            plainText={item.plainText}
            mentions={item.mentions}
            selfMri={selfMri}
            highlightQuery={highlightQuery}
            onOpenImage={onOpenImage}
            onHoverLink={onHoverLink}
          />
        )}
        <AdaptiveCardView cards={item.cards} onOpenImage={onOpenImage} onHoverLink={onHoverLink} />
      </div>
    );
  }

  let avatarSlot: React.ReactNode;
  if (startsGroup && onOpenSenderCard) {
    avatarSlot = (
      <button
        type="button"
        aria-label={`View ${item.fromDisplayName} profile`}
        onClick={triggerSenderCard}
        className="cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <SenderAvatar
          label={item.fromDisplayName}
          seed={item.fromMri}
          own={item.isSelf}
          size={36}
        />
      </button>
    );
  } else if (startsGroup) {
    avatarSlot = (
      <SenderAvatar label={item.fromDisplayName} seed={item.fromMri} own={item.isSelf} size={36} />
    );
  } else {
    avatarSlot = (
      <time
        dateTime={item.createdAt}
        title={formatExact(item.createdAt)}
        className="absolute inset-x-0 top-1 text-center text-meta whitespace-nowrap text-muted tabular opacity-0 transition-opacity duration-120 group-hover:opacity-100"
      >
        {formatShortClock(item.createdAt)}
      </time>
    );
  }

  let quoteBlock: React.ReactNode = null;
  if (item.quote !== null) {
    const quoteTargetId = item.quote.messageId;
    if (quoteTargetId !== null && onJumpToMessage) {
      quoteBlock = (
        <button
          type="button"
          data-jump-quote={quoteTargetId}
          onClick={() => onJumpToMessage(quoteTargetId)}
          className="group/quote my-1.5 block w-full max-w-[72ch] cursor-pointer border-l border-hairline-strong py-0.5 pl-3 text-left text-label transition-colors"
        >
          <div className="font-medium text-fg-read transition-colors group-hover/quote:text-fg">
            {item.quote.authorName}
          </div>
          <div className="truncate text-secondary transition-colors group-hover/quote:text-fg-body">
            {item.quote.content}
          </div>
        </button>
      );
    } else {
      quoteBlock = (
        <blockquote className="my-1.5 max-w-[72ch] border-l border-hairline-strong pl-3 text-label">
          <div className="font-medium text-fg-read">{item.quote.authorName}</div>
          <div className="truncate text-secondary">{item.quote.content}</div>
        </blockquote>
      );
    }
  }

  return (
    <div>
      {dayLine !== null ? (
        <div
          data-day-divider={dayLine}
          className="flex items-center gap-3 px-2 pt-5 pb-1.5"
          role="separator"
          aria-label={dayLine}
        >
          <span className="text-meta font-medium text-secondary">{dayLine}</span>
          <span className="h-px flex-1 bg-hairline" />
        </div>
      ) : null}

      {unreadDivider ? (
        <div
          data-unread-divider=""
          className="flex items-center gap-3 px-2 pt-3 pb-1"
          role="separator"
          aria-label="New messages"
        >
          <span className="h-px flex-1 bg-hairline-strong" />
          <span className="text-meta font-semibold text-fg">New</span>
          <span className="h-px flex-1 bg-hairline-strong" />
        </div>
      ) : null}

      <article
        data-message
        data-message-id={item.id}
        data-compacted={startsGroup ? undefined : "true"}
        data-highlighted={highlighted ? "true" : undefined}
        onPointerLeave={settleToolbar}
        className={`group relative min-h-7 rounded-row px-2 transition-colors duration-120 ease-(--ease-out-quick) ${
          highlighted ? "bg-open" : "hover:bg-faint"
        } ${startsGroup ? "mt-1.5 pt-2 pb-1" : "py-0.5"} ${
          item.pendingStatus === "sending" ? "opacity-70" : ""
        }`}
      >
        <div className="flex gap-3">
          <div className="relative flex w-9 shrink-0 flex-col items-center">
            {avatarSlot}
            {hasThread ? <span className="mt-1 w-px flex-1 bg-hairline-strong" /> : null}
          </div>

          <div
            className="min-w-0 flex-1"
            title={startsGroup ? undefined : formatExact(item.createdAt)}
          >
            {headerRow}

            {quoteBlock}

            {messageBody}

            <PendingMessageBanner
              item={item}
              onRetry={onRetryPendingMessage}
              onDismiss={onDismissPendingMessage}
            />

            {item.editedAt && !item.deleted && !editing ? (
              <span className="text-meta text-muted" title={formatExact(item.editedAt)}>
                Edited
              </span>
            ) : null}

            {item.deleted ? null : (
              <AttachmentList
                attachments={item.attachments}
                onOpenImage={onOpenImage}
                onHoverLink={onHoverLink}
              />
            )}

            {!item.deleted && item.reactions.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pb-1">
                {item.reactions.map((reaction) => {
                  const emoji = reactionKeyToEmoji(reaction.key);
                  return (
                    <button
                      key={reaction.key}
                      type="button"
                      aria-pressed={reaction.selfReacted}
                      aria-label={`${reaction.key}, ${reaction.count}`}
                      onClick={() =>
                        void onToggleReaction(item.id, reaction.key, reaction.selfReacted)
                      }
                      className={`inline-flex h-chip items-center gap-1.5 rounded-full pr-2.5 pl-2 text-label transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${
                        reaction.selfReacted
                          ? "bg-chip font-medium text-fg ring-1 ring-hairline-strong ring-inset"
                          : "bg-soft text-fg-read hover:text-fg"
                      }`}
                    >
                      <span aria-hidden="true">{emoji}</span>
                      <span className="tabular">{reaction.count}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-label="Add reaction"
                  onClick={() => setEmojiPickerOpen((open) => !open)}
                  className="inline-flex h-chip items-center justify-center rounded-full bg-soft px-2 text-icon transition-colors hover:text-fg"
                >
                  <SmilePlusIcon {...SMALL_ICON} />
                </button>
              </div>
            ) : null}

            {showSeenState && !isPending ? (
              <SeenByPopover
                isDirectChat={isDirectChat}
                readByCount={item.readByCount}
                readers={seenByReaders ?? []}
                nowMillis={nowMillis}
              />
            ) : null}
          </div>
        </div>

        {hasThread ? (
          <div className="flex h-6 items-start">
            <span
              aria-hidden="true"
              className="ml-[17.5px] h-3 w-5 shrink-0 rounded-bl-[7px] border-b border-l border-hairline-strong"
            />
            <button
              type="button"
              data-thread-open
              onClick={() => onOpenThread(item)}
              className="mt-[3px] ml-2.5 rounded-clip text-label font-medium text-fg-read transition-colors duration-120 hover:text-fg"
            >
              {item.replyCount === 1 ? "1 reply" : `${item.replyCount} replies`}
            </button>
          </div>
        ) : null}

        {!item.deleted && !editing && !isPending ? (
          <div
            onKeyDown={(event) => {
              if (deleteArmed && event.key === "Escape") {
                event.stopPropagation();
                disarmDelete(true);
              }
            }}
            className={`absolute top-0 right-2 flex items-center gap-px rounded-button border border-popover-border bg-popover transition-opacity duration-120 ease-(--ease-out-quick) group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 ${
              toolbarPinned ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            {deleteArmed ? (
              <>
                <span className="pr-1 pl-2 text-label text-fg-read">Delete this message?</span>
                <Button
                  tone="plain"
                  size="small"
                  className="text-danger hover:text-danger"
                  onClick={() => {
                    disarmDelete(false);
                    void onDeleteMessage(item.id);
                  }}
                >
                  Delete
                </Button>
                <Button tone="plain" size="small" autoFocus onClick={() => disarmDelete(true)}>
                  Keep
                </Button>
              </>
            ) : (
              <>
                {QUICK_REACTIONS.slice(0, QUICK_REACTION_COUNT).map((choice) => {
                  const reacted = reactedKeys.has(choice.key);
                  return (
                    <button
                      key={choice.key}
                      type="button"
                      aria-label={`React with ${choice.label}`}
                      aria-pressed={reacted}
                      title={choice.label}
                      onClick={() => {
                        setEmojiPickerOpen(false);
                        void onToggleReaction(item.id, choice.key, reacted);
                      }}
                      className={`flex size-small-button items-center justify-center rounded-button text-ui transition-[scale,background-color] duration-120 ease-(--ease-out-quick) hover:bg-soft active:[scale:var(--motion-press-icon-scale)] ${
                        reacted ? "bg-chip" : ""
                      }`}
                    >
                      <span aria-hidden="true">{choice.emoji}</span>
                    </button>
                  );
                })}
                <IconButton
                  label="More reactions"
                  size="small"
                  active={emojiPickerOpen}
                  onClick={() => setEmojiPickerOpen((open) => !open)}
                >
                  <SmilePlusIcon {...SMALL_ICON} />
                </IconButton>
                <IconButton label="Quote in reply" size="small" onClick={() => onSetReplyTo(item)}>
                  <ReplyIcon {...SMALL_ICON} />
                </IconButton>
                {isChannel ? (
                  <IconButton
                    label="Reply in thread"
                    size="small"
                    onClick={() => onOpenThread(item)}
                  >
                    <MessageSquareReplyIcon {...SMALL_ICON} />
                  </IconButton>
                ) : null}
                <IconButton
                  label="Forward message"
                  size="small"
                  onClick={() => onOpenForward(item)}
                >
                  <ForwardIcon {...SMALL_ICON} />
                </IconButton>
                <IconButton
                  label={item.pinned ? "Unpin message" : "Pin message"}
                  size="small"
                  active={item.pinned}
                  onClick={() => void onTogglePin(item.id, !item.pinned)}
                >
                  <PinIcon {...SMALL_ICON} />
                </IconButton>
                <IconButton
                  label={item.bookmarked ? "Remove bookmark" : "Bookmark message"}
                  size="small"
                  active={item.bookmarked}
                  onClick={() => void onToggleBookmark(item.id, !item.bookmarked)}
                >
                  <BookmarkIcon
                    {...SMALL_ICON}
                    className={item.bookmarked ? "fill-amber text-amber" : undefined}
                  />
                </IconButton>
                {item.isSelf ? (
                  <>
                    <IconButton label="Edit message" size="small" onClick={startEdit}>
                      <PencilIcon {...SMALL_ICON} />
                    </IconButton>
                    <IconButton
                      label="Delete message"
                      size="small"
                      autoFocus={focusDeleteTrigger}
                      onBlur={() => setFocusDeleteTrigger(false)}
                      onClick={() => {
                        setFocusDeleteTrigger(false);
                        setDeleteArmed(true);
                      }}
                    >
                      <Trash2Icon {...SMALL_ICON} />
                    </IconButton>
                  </>
                ) : null}

                <EmojiPickerPopover
                  open={emojiPickerOpen}
                  reactedKeys={reactedKeys}
                  onSelect={(key) => void onToggleReaction(item.id, key, reactedKeys.has(key))}
                  onClose={() => setEmojiPickerOpen(false)}
                />
              </>
            )}
          </div>
        ) : null}
      </article>
    </div>
  );
}
