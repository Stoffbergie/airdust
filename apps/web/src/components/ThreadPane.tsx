import { LegendList } from "@legendapp/list/react";
import type {
  Account,
  Conversation,
  Message,
  MessageMention,
  PresenceInfo,
} from "@teamdust/contracts";
import {
  parseRichMessageHtml,
  type RichNode,
  sanitizeImageUrl,
} from "@teamdust/shared/richMessage";
import {
  BellIcon,
  BellOffIcon,
  BookmarkIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  MessageSquareDotIcon,
  PhoneIcon,
  PinIcon,
  StarIcon,
  UploadIcon,
  UsersIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { dayKey, formatClock, formatDayLine, formatExact } from "../lib/dayWords.ts";
import { buildDraftKey } from "../lib/drafts.ts";
import { presenceLabel } from "../lib/presence.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { AdaptiveCardView } from "./AdaptiveCardView.tsx";
import { type EnlargedImage, type ImageGalleryState, ImageViewer } from "./ImageViewer.tsx";
import {
  MessageComposer,
  type MessageComposerHandle,
  type SendRejection,
} from "./MessageComposer.tsx";
import {
  AttachmentList,
  type DisplayMessage,
  MessageRow,
  PendingMessageBanner,
  type PendingMessageStatus,
} from "./MessageRow.tsx";
import { RichMessageBody } from "./RichMessageBody.tsx";
import { SenderAvatar, SpaceAvatar } from "./SenderAvatar.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, MARKER_ICON, SMALL_ICON } from "./ui/icons.tsx";
import { WindowLead } from "./ui/window-lead.tsx";

const GROUP_WINDOW_MILLIS = 5 * 60_000;
const DRAWER = "flex shrink-0 flex-col border-l border-hairline bg-ground";
const THREAD_DRAWER = `${DRAWER} w-thread @max-[820px]:absolute @max-[820px]:inset-0 @max-[820px]:z-20 @max-[820px]:w-full @max-[820px]:border-l-0`;
const MEMBERS_DRAWER = `${DRAWER} w-members @max-[620px]:absolute @max-[620px]:inset-0 @max-[620px]:z-20 @max-[620px]:w-full @max-[620px]:border-l-0`;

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

export type { DisplayMessage, PendingMessageStatus, SendRejection };

interface ThreadPaneProps {
  readonly tenantId: string | null;
  readonly selfMri: string | null;
  readonly conversation: Conversation | null;
  readonly activeAccount: Account | null;
  readonly activeAccountColor?: string | undefined;
  readonly messages: ReadonlyArray<DisplayMessage>;
  readonly hasMoreMessages?: boolean;
  readonly loadingOlderMessages?: boolean;
  readonly typingUsers?: ReadonlyArray<TypingUser>;
  readonly threadRoot: Message | null;
  readonly threadReplies: ReadonlyArray<DisplayMessage>;
  readonly presenceByMri: Readonly<Record<string, PresenceInfo>>;
  readonly replyTo: Message | null;
  readonly showSidebarToggle?: boolean;
  readonly onToggleSidebar?: () => void;
  readonly onLoadOlderMessages?: () => void;
  readonly onSetReplyTo: (message: Message | null) => void;
  readonly onOpenThread: (message: Message | null) => void;
  readonly onOpenForward: (message: Message) => void;
  readonly onSendMessage: (payload: {
    readonly html: string;
    readonly plainText: string;
    readonly mentions: ReadonlyArray<MessageMention>;
    readonly subject?: string | undefined;
    readonly rootMessageId?: string | undefined;
  }) => Promise<SendRejection | null>;
  readonly onRetryPendingMessage: (clientMessageId: string) => void;
  readonly onDismissPendingMessage: (clientMessageId: string) => void;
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
  readonly onToggleMuted: () => void;
  readonly onToggleSaved: () => void;
  readonly onOpenSnooze: () => void;
  readonly onStartCall?: (options: {
    readonly peerMri: string;
    readonly peerDisplayName: string;
    readonly conversationId: string;
    readonly audioOnly: boolean;
  }) => void;
  readonly onTyping?: () => void;
}

interface TranscriptRow {
  readonly message: DisplayMessage;
  readonly startsGroup: boolean;
  readonly dayLine: string | null;
}

function buildTranscript(
  messages: ReadonlyArray<DisplayMessage>,
  nowMillis: number,
): Array<TranscriptRow> {
  return messages.map((message, index) => {
    const previous = messages[index - 1];
    const newDay =
      previous === undefined || dayKey(previous.createdAt) !== dayKey(message.createdAt);
    const sameSender = previous !== undefined && previous.fromMri === message.fromMri;
    const closeInTime =
      previous !== undefined &&
      Date.parse(message.createdAt) - Date.parse(previous.createdAt) < GROUP_WINDOW_MILLIS;
    const previousHasThread = previous !== undefined && previous.replyCount > 0;
    const continuesGroup =
      !newDay &&
      sameSender &&
      closeInTime &&
      !previousHasThread &&
      message.replyCount === 0 &&
      message.subject === null &&
      message.quote === null;
    return {
      message,
      startsGroup: !continuesGroup,
      dayLine: newDay ? formatDayLine(message.createdAt, nowMillis) : null,
    };
  });
}

function memberCountWords(count: number): string {
  return count === 1 ? "1 member" : `${count} members`;
}

function subtitleFor(conversation: Conversation, presence: PresenceInfo | undefined): string {
  if (conversation.kind === "dm") {
    if (presence === undefined) return "";
    const words = presenceLabel(presence.availability);
    return presence.statusMessage ? `${words} · ${presence.statusMessage}` : words;
  }
  const members = memberCountWords(conversation.memberCount);
  if (conversation.kind === "channel" && conversation.teamName) {
    return `${conversation.teamName} · ${members}`;
  }
  if (conversation.kind === "meeting") return `Meeting chat · ${members}`;
  return members;
}

function collectConversationImages(
  messages: ReadonlyArray<Message>,
  threadReplies: ReadonlyArray<Message>,
): ReadonlyArray<EnlargedImage> {
  const images: Array<EnlargedImage> = [];
  const seen = new Set<string>();
  const push = (rawSrc: string, alt: string, name?: string) => {
    const safeSrc = sanitizeImageUrl(rawSrc);
    if (safeSrc === null || seen.has(safeSrc)) return;
    seen.add(safeSrc);
    images.push({ src: safeSrc, alt, name });
  };
  const visitNodes = (nodes: ReadonlyArray<RichNode>) => {
    for (const node of nodes) {
      if (node.kind === "image") {
        push(node.src, node.alt, node.alt || "Inline image");
      } else if ("children" in node) {
        visitNodes(node.children);
      } else if (node.kind === "list") {
        for (const item of node.items) visitNodes(item);
      } else if (node.kind === "table") {
        for (const row of node.rows) {
          for (const cell of row.cells) visitNodes(cell);
        }
      }
    }
  };
  for (const msg of [...messages, ...threadReplies]) {
    if (msg.deleted) continue;
    if (/<img\b/i.test(msg.contentHtml)) {
      visitNodes(parseRichMessageHtml(msg.contentHtml, { stripReplyQuote: true }));
    }
    for (const att of msg.attachments) {
      if (att.isImage) push(att.url, att.name, att.name);
    }
    for (const card of msg.cards) {
      for (const blk of card.blocks) {
        if (blk._tag === "Image") push(blk.url, blk.alt, blk.alt || card.title || "Card image");
      }
    }
  }
  return images;
}

function ThreadReply({
  reply,
  last,
  selfMri,
  onOpenImage,
  onHoverLink,
  onRetryPendingMessage,
  onDismissPendingMessage,
}: {
  readonly reply: DisplayMessage;
  readonly last: boolean;
  readonly selfMri: string | null;
  readonly onOpenImage: (image: EnlargedImage) => void;
  readonly onHoverLink?: ((href: string | null) => void) | undefined;
  readonly onRetryPendingMessage: (clientMessageId: string) => void;
  readonly onDismissPendingMessage: (clientMessageId: string) => void;
}) {
  return (
    <div className={`flex gap-3 ${reply.pendingStatus === "sending" ? "opacity-70" : ""}`}>
      <div className="flex w-7 shrink-0 flex-col items-center">
        <span className="h-2.5 w-px bg-hairline-strong" />
        <SenderAvatar
          label={reply.fromDisplayName}
          seed={reply.fromMri}
          own={reply.isSelf}
          size={20}
        />
        {last ? null : <span className="w-px flex-1 bg-hairline-strong" />}
      </div>
      <div className="min-w-0 flex-1 pt-2.5 pb-2">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-label font-semibold text-fg">{reply.fromDisplayName}</span>
          {reply.pendingStatus === "sending" ? (
            <span className="shrink-0 text-meta text-muted">Sending…</span>
          ) : (
            <time
              dateTime={reply.createdAt}
              title={formatExact(reply.createdAt)}
              className="tabular shrink-0 text-meta text-secondary"
            >
              {formatClock(reply.createdAt)}
            </time>
          )}
        </div>
        {reply.deleted ? (
          <p className="mt-0.5 text-ui text-muted">This message was deleted.</p>
        ) : (
          <>
            {reply.subject ? (
              <div className="mt-0.5 select-text text-ui font-semibold text-fg">
                {reply.subject}
              </div>
            ) : null}
            <RichMessageBody
              contentHtml={reply.contentHtml}
              plainText={reply.plainText}
              mentions={reply.mentions}
              selfMri={selfMri}
              compact
              onOpenImage={onOpenImage}
              onHoverLink={onHoverLink}
            />
            <AdaptiveCardView
              cards={reply.cards}
              onOpenImage={onOpenImage}
              onHoverLink={onHoverLink}
            />
            <AttachmentList
              attachments={reply.attachments}
              onOpenImage={onOpenImage}
              onHoverLink={onHoverLink}
            />
            <PendingMessageBanner
              item={reply}
              compact
              onRetry={onRetryPendingMessage}
              onDismiss={onDismissPendingMessage}
            />
          </>
        )}
      </div>
    </div>
  );
}

export function ThreadPane({
  tenantId: _tenantId,
  selfMri,
  conversation,
  activeAccount,
  activeAccountColor,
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
  onLoadOlderMessages,
  onSetReplyTo,
  onOpenThread,
  onOpenForward,
  onSendMessage,
  onRetryPendingMessage,
  onDismissPendingMessage,
  onSendAttachment,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onTogglePin,
  onToggleBookmark,
  onToggleRead,
  onToggleFavorite,
  onToggleMuted,
  onToggleSaved,
  onOpenSnooze,
  onStartCall,
  onTyping,
}: ThreadPaneProps) {
  const [membersOpen, setMembersOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [gallery, setGallery] = useState<ImageGalleryState | null>(null);
  const [hoveredLinkState, setHoveredLinkState] = useState<{
    readonly conversationId: string;
    readonly threadRootId: string | null;
    readonly messagesRef: ReadonlyArray<Message>;
    readonly repliesRef: ReadonlyArray<Message>;
    readonly href: string;
  } | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const composerRef = useRef<MessageComposerHandle>(null);

  const nowMillis = useNowMillis();
  const transcript = useMemo(() => buildTranscript(messages, nowMillis), [messages, nowMillis]);
  const conversationImages = useMemo(
    () => collectConversationImages(messages, threadReplies),
    [messages, threadReplies],
  );
  const openImage = (target: EnlargedImage) => {
    const idx = conversationImages.findIndex((entry) => entry.src === target.src);
    if (idx >= 0) {
      setGallery({ images: conversationImages, index: idx });
      return;
    }
    setGallery({ images: [target], index: 0 });
  };
  const stepGallery = (delta: number) => {
    setGallery((prev) => {
      if (prev === null || prev.images.length <= 1) return prev;
      const nextIndex = (prev.index + delta + prev.images.length) % prev.images.length;
      return { ...prev, index: nextIndex };
    });
  };
  const activeConversationKey =
    conversation === null ? null : `${conversation.tenantId}:${conversation.id}`;
  const activeThreadRootId = threadRoot?.id ?? null;
  const setHoveredLink = (href: string | null) => {
    if (href === null || activeConversationKey === null) {
      setHoveredLinkState(null);
      return;
    }
    setHoveredLinkState({
      conversationId: activeConversationKey,
      threadRootId: activeThreadRootId,
      messagesRef: messages,
      repliesRef: threadReplies,
      href,
    });
  };
  const hoveredLink =
    activeConversationKey !== null &&
    hoveredLinkState?.conversationId === activeConversationKey &&
    hoveredLinkState.threadRootId === activeThreadRootId &&
    hoveredLinkState.messagesRef === messages &&
    hoveredLinkState.repliesRef === threadReplies
      ? hoveredLinkState.href
      : null;
  const latestSelfMessageId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const candidate = messages[index];
      if (
        candidate &&
        candidate.isSelf &&
        !candidate.deleted &&
        candidate.pendingStatus === undefined
      ) {
        return candidate.id;
      }
    }
    return null;
  }, [messages]);
  const pinnedMessages = useMemo(() => messages.filter((m) => m.pinned && !m.deleted), [messages]);
  const typingLabel = formatTypingLabel(typingUsers);
  const replies = threadReplies.filter((reply) => reply.id !== threadRoot?.id);
  const lead =
    showSidebarToggle && onToggleSidebar ? <WindowLead onShowSidebar={onToggleSidebar} /> : null;

  if (conversation === null) {
    return (
      <main className="relative flex min-w-0 flex-1 flex-col">
        <div className="app-drag flex h-topline shrink-0 items-center px-reader pt-topline-pad">
          {lead}
        </div>
        <div className="flex flex-1 flex-col justify-center px-reader pb-24">
          <h1 className="text-title text-fg">No chat open</h1>
          <p className="mt-1 text-ui text-secondary">
            Choose a chat from the list to read it here.
          </p>
        </div>
      </main>
    );
  }

  const isChannel = conversation.kind === "channel";
  const otherPresence = conversation.otherMri ? presenceByMri[conversation.otherMri] : undefined;
  const subtitle = subtitleFor(conversation, otherPresence);
  const unread = conversation.isUnread || conversation.unreadCount > 0;

  const accountMismatch =
    activeAccount !== null && conversation.tenantId !== activeAccount.tenantId;

  const handleDragEnter = (event: React.DragEvent) => {
    if (accountMismatch || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (event: React.DragEvent) => {
    if (accountMismatch || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: React.DragEvent) => {
    if (accountMismatch || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (event: React.DragEvent) => {
    if (accountMismatch || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      composerRef.current?.addFiles(files);
    }
  };

  const mainDraftKey = buildDraftKey(conversation.tenantId, conversation.id);

  return (
    <main
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="@container relative flex min-w-0 flex-1 overflow-hidden"
    >
      {isDraggingFiles ? (
        <div
          data-drop-overlay=""
          className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-scrim p-8"
        >
          <div className="flex flex-col items-center gap-2 rounded-panel border border-dashed border-hairline-strong bg-panel px-10 py-8 text-center shadow-panel">
            <span className="flex size-10 items-center justify-center rounded-full bg-soft text-fg">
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
        <header className="app-drag flex h-topline shrink-0 items-center gap-3 border-b border-hairline px-reader pt-topline-pad">
          {lead}

          {conversation.kind === "dm" ? (
            <SenderAvatar
              label={conversation.title}
              seed={conversation.otherMri ?? conversation.id}
              size={28}
              availability={otherPresence?.availability}
            />
          ) : (
            <SpaceAvatar kind={conversation.kind} size={28} />
          )}

          <div className="flex min-w-0 flex-1 flex-col">
            <h1 className="select-text truncate text-heading text-fg">{conversation.title}</h1>
            {subtitle.length > 0 ? (
              <p className="truncate text-meta text-secondary">{subtitle}</p>
            ) : null}
          </div>

          <div className="-mr-1.5 flex shrink-0 items-center gap-0.5">
            {conversation.kind === "dm" && conversation.otherMri && onStartCall ? (
              <>
                <IconButton
                  label="Audio call"
                  onClick={() =>
                    onStartCall({
                      peerMri: conversation.otherMri as string,
                      peerDisplayName: conversation.title,
                      conversationId: conversation.id,
                      audioOnly: true,
                    })
                  }
                >
                  <PhoneIcon {...ICON} />
                </IconButton>
                <IconButton
                  label="Video call"
                  onClick={() =>
                    onStartCall({
                      peerMri: conversation.otherMri as string,
                      peerDisplayName: conversation.title,
                      conversationId: conversation.id,
                      audioOnly: false,
                    })
                  }
                >
                  <VideoIcon {...ICON} />
                </IconButton>
              </>
            ) : null}
            <IconButton label={unread ? "Mark read" : "Mark unread"} onClick={onToggleRead}>
              <MessageSquareDotIcon {...ICON} />
            </IconButton>
            <IconButton
              label={conversation.snoozedUntil ? "Change snooze" : "Snooze"}
              onClick={onOpenSnooze}
            >
              <ClockIcon {...ICON} />
            </IconButton>
            <IconButton
              label={conversation.favorite ? "Remove favorite" : "Favorite"}
              aria-pressed={conversation.favorite}
              onClick={onToggleFavorite}
            >
              <StarIcon
                {...ICON}
                className={conversation.favorite ? "fill-amber text-amber" : undefined}
              />
            </IconButton>
            <IconButton
              label={conversation.muted ? "Unmute" : "Mute"}
              aria-pressed={conversation.muted}
              active={conversation.muted}
              onClick={onToggleMuted}
            >
              {conversation.muted ? <BellOffIcon {...ICON} /> : <BellIcon {...ICON} />}
            </IconButton>
            <IconButton
              label={conversation.saved ? "Remove from Saved" : "Save"}
              aria-pressed={conversation.saved}
              onClick={onToggleSaved}
            >
              <BookmarkIcon {...ICON} className={conversation.saved ? "fill-current" : undefined} />
            </IconButton>
            <IconButton
              label="Members"
              active={membersOpen && threadRoot === null}
              aria-expanded={membersOpen && threadRoot === null}
              onClick={() => {
                if (threadRoot !== null) {
                  onOpenThread(null);
                  setMembersOpen(true);
                } else {
                  setMembersOpen((open) => !open);
                }
              }}
            >
              <UsersIcon {...ICON} />
            </IconButton>
          </div>
        </header>

        {pinnedMessages.length > 0 ? (
          <div
            data-pinned-bar=""
            className="shrink-0 border-b border-hairline bg-faint px-reader py-2"
          >
            <button
              type="button"
              aria-expanded={pinnedOpen}
              onClick={() => setPinnedOpen((open) => !open)}
              className="flex w-full items-center gap-2 text-left text-label"
            >
              <PinIcon {...MARKER_ICON} className="shrink-0 text-icon" />
              <span className="shrink-0 font-medium text-fg">{pinnedMessages.length} pinned</span>
              <span className="min-w-0 flex-1 truncate text-secondary">
                {pinnedMessages[pinnedMessages.length - 1]?.subject ??
                  pinnedMessages[pinnedMessages.length - 1]?.plainText}
              </span>
              {pinnedOpen ? (
                <ChevronUpIcon {...SMALL_ICON} className="shrink-0 text-secondary" />
              ) : (
                <ChevronDownIcon {...SMALL_ICON} className="shrink-0 text-secondary" />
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
                      className="shrink-0 text-meta text-secondary hover:text-fg"
                    >
                      Unpin
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 px-5" onScrollCapture={() => setHoveredLinkState(null)}>
          {transcript.length === 0 ? (
            <div className="flex h-full items-end px-2 pb-3 text-ui text-secondary">
              {isChannel ? "No posts in this channel yet." : "No messages yet."}
            </div>
          ) : (
            <LegendList
              key={`${conversation.tenantId}:${conversation.id}`}
              data={transcript}
              keyExtractor={(row) => row.message.id}
              estimatedItemSize={64}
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
                      <span className="text-meta text-muted">Loading earlier messages…</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onLoadOlderMessages?.()}
                        className="rounded-clip px-2 py-0.5 text-meta text-secondary transition-colors duration-120 hover:text-fg"
                      >
                        Load earlier messages
                      </button>
                    )}
                  </div>
                ) : null
              }
              style={{ height: "100%" }}
              renderItem={({ item: row }) => (
                <MessageRow
                  item={row.message}
                  selfMri={selfMri}
                  startsGroup={row.startsGroup}
                  dayLine={row.dayLine}
                  isChannel={isChannel}
                  isDirectChat={conversation.kind === "dm"}
                  showSeenState={
                    row.message.id === latestSelfMessageId && row.message.readByCount > 1
                  }
                  onOpenImage={openImage}
                  onHoverLink={setHoveredLink}
                  onSetReplyTo={onSetReplyTo}
                  onOpenThread={onOpenThread}
                  onOpenForward={onOpenForward}
                  onRetryPendingMessage={onRetryPendingMessage}
                  onDismissPendingMessage={onDismissPendingMessage}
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

        {hoveredLink !== null ? (
          <div
            data-link-status=""
            className="pointer-events-none absolute bottom-2 left-3 z-30 max-w-lg truncate rounded-clip border border-popover-border bg-popover/95 px-2.5 py-1 text-meta text-secondary shadow-popover"
          >
            {hoveredLink}
          </div>
        ) : null}

        {typingLabel !== null ? (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 px-reader pt-1 text-meta text-secondary"
          >
            {typingLabel}
          </div>
        ) : null}

        <MessageComposer
          ref={composerRef}
          key={mainDraftKey}
          draftKey={mainDraftKey}
          allowSubject={isChannel}
          placeholder={
            isChannel ? `Post in ${conversation.title}` : `Message ${conversation.title}`
          }
          members={conversation.members}
          replyTo={replyTo}
          sendingAccount={activeAccount}
          sendingAccountColor={activeAccountColor}
          accountMismatch={accountMismatch}
          onClearReplyTo={() => onSetReplyTo(null)}
          {...(onTyping ? { onTyping } : {})}
          onRestoreReplyTo={onSetReplyTo}
          onSend={(payload) => onSendMessage(payload)}
          onDismissPending={onDismissPendingMessage}
          onSendAttachment={onSendAttachment}
        />
      </div>

      {threadRoot !== null ? (
        <aside aria-label="Thread" className={THREAD_DRAWER}>
          <div className="flex h-topline shrink-0 items-center justify-between border-b border-hairline pr-3 pl-5 pt-topline-pad">
            <div className="flex min-w-0 flex-col">
              <h2 className="text-heading text-fg">Thread</h2>
              <p className="truncate text-meta text-secondary">{conversation.title}</p>
            </div>
            <IconButton label="Close thread" onClick={() => onOpenThread(null)}>
              <XIcon {...ICON} />
            </IconButton>
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-2"
            onScrollCapture={() => setHoveredLinkState(null)}
          >
            <div className="flex gap-3">
              <div className="flex w-7 shrink-0 flex-col items-center">
                <SenderAvatar
                  label={threadRoot.fromDisplayName}
                  seed={threadRoot.fromMri}
                  own={threadRoot.isSelf}
                  size={28}
                />
                {replies.length > 0 ? (
                  <span className="mt-1 w-px flex-1 bg-hairline-strong" />
                ) : null}
              </div>
              <div className="min-w-0 flex-1 pb-2">
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-ui font-semibold text-fg">
                    {threadRoot.fromDisplayName}
                  </span>
                  <time
                    dateTime={threadRoot.createdAt}
                    title={formatExact(threadRoot.createdAt)}
                    className="tabular shrink-0 text-meta text-secondary"
                  >
                    {formatClock(threadRoot.createdAt)}
                  </time>
                </div>
                {threadRoot.subject ? (
                  <div className="mt-0.5 select-text text-ui font-semibold text-fg">
                    {threadRoot.subject}
                  </div>
                ) : null}
                <RichMessageBody
                  contentHtml={threadRoot.contentHtml}
                  plainText={threadRoot.plainText}
                  mentions={threadRoot.mentions}
                  selfMri={selfMri}
                  onOpenImage={openImage}
                  onHoverLink={setHoveredLink}
                />
                <AdaptiveCardView
                  cards={threadRoot.cards}
                  onOpenImage={openImage}
                  onHoverLink={setHoveredLink}
                />
                <AttachmentList
                  attachments={threadRoot.attachments}
                  onOpenImage={openImage}
                  onHoverLink={setHoveredLink}
                />
              </div>
            </div>

            {replies.length === 0 ? (
              <p className="pt-3 pl-10 text-label text-secondary">No replies yet.</p>
            ) : (
              replies.map((reply, index) => (
                <ThreadReply
                  key={reply.id}
                  reply={reply}
                  last={index === replies.length - 1}
                  selfMri={selfMri}
                  onOpenImage={openImage}
                  onHoverLink={setHoveredLink}
                  onRetryPendingMessage={onRetryPendingMessage}
                  onDismissPendingMessage={onDismissPendingMessage}
                />
              ))
            )}
          </div>

          <MessageComposer
            key={buildDraftKey(conversation.tenantId, conversation.id, threadRoot.id)}
            draftKey={buildDraftKey(conversation.tenantId, conversation.id, threadRoot.id)}
            compact
            placeholder="Reply in thread"
            members={conversation.members}
            replyTo={null}
            sendingAccount={activeAccount}
            sendingAccountColor={activeAccountColor}
            accountMismatch={accountMismatch}
            onClearReplyTo={() => {}}
            {...(onTyping ? { onTyping } : {})}
            onSend={(payload) => onSendMessage({ ...payload, rootMessageId: threadRoot.id })}
            onDismissPending={onDismissPendingMessage}
            onSendAttachment={(file) => onSendAttachment({ ...file, rootMessageId: threadRoot.id })}
          />
        </aside>
      ) : null}

      {membersOpen && threadRoot === null ? (
        <aside aria-label="Members" className={MEMBERS_DRAWER}>
          <div className="flex h-topline shrink-0 items-center justify-between border-b border-hairline pr-3 pl-5 pt-topline-pad">
            <h2 className="flex items-baseline gap-2 text-heading text-fg">
              Members
              <span className="tabular text-meta font-normal text-muted">
                {conversation.members.length}
              </span>
            </h2>
            <IconButton label="Close members" onClick={() => setMembersOpen(false)}>
              <XIcon {...ICON} />
            </IconButton>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {conversation.members.map((member) => {
              const info = presenceByMri[member.mri];
              const detail = info ? presenceLabel(info.availability) : (member.email ?? "");
              return (
                <li key={member.mri} className="flex h-12 items-center gap-3 px-3">
                  <SenderAvatar
                    label={member.displayName}
                    seed={member.mri}
                    size={28}
                    availability={info?.availability}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="select-text truncate text-ui text-fg">{member.displayName}</div>
                    {detail.length > 0 ? (
                      <div className="truncate text-meta text-secondary">{detail}</div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </aside>
      ) : null}

      {gallery !== null ? (
        <ImageViewer gallery={gallery} onStep={stepGallery} onClose={() => setGallery(null)} />
      ) : null}
    </main>
  );
}
