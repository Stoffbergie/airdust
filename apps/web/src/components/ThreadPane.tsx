import { LegendList, type LegendListRef } from "@legendapp/list/react";
import type {
  Account,
  Conversation,
  Message,
  MessageMention,
  PresenceInfo,
  SearchResult,
  UserProfile,
} from "@teamdust/contracts";
import { parseConsumptionHorizonMs } from "@teamdust/shared/messageFormat";
import {
  parseRichMessageHtml,
  type RichNode,
  sanitizeImageUrl,
} from "@teamdust/shared/richMessage";
import {
  ArrowUpIcon,
  BellIcon,
  BellOffIcon,
  BookmarkIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  MessageSquareDotIcon,
  PhoneIcon,
  PinIcon,
  SearchIcon,
  StarIcon,
  UploadIcon,
  UsersIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { dayKey, formatClock, formatDayLine, formatExact } from "../lib/dayWords.ts";
import { buildDraftKey } from "../lib/drafts.ts";
import type { OutboxItem } from "../lib/outbox.ts";
import { presenceLabel } from "../lib/presence.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { AdaptiveCardView } from "./AdaptiveCardView.tsx";
import { type EnlargedImage, type ImageGalleryState, ImageViewer } from "./ImageViewer.tsx";
import { InChatFindBar } from "./InChatFindBar.tsx";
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
import { OutboxTray } from "./OutboxTray.tsx";
import { RichMessageBody } from "./RichMessageBody.tsx";
import { SenderAvatar, SpaceAvatar } from "./SenderAvatar.tsx";
import { SenderCardPopover, type SenderCardTarget } from "./SenderCardPopover.tsx";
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

export interface JumpToMessageRequest {
  readonly conversationId: string;
  readonly messageId: string;
  readonly openThread?: boolean | undefined;
  readonly seq: number;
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

function computeFirstUnreadMessageId(
  conversation: Conversation | null,
  messages: ReadonlyArray<Message>,
): string | null {
  if (conversation === null) return null;
  if (!conversation.isUnread && conversation.unreadCount <= 0) return null;
  const nonSelf = messages.filter((m) => !m.isSelf && !m.deleted);
  if (nonSelf.length === 0) return null;

  const horizonMs = parseConsumptionHorizonMs(conversation.consumptionHorizon);
  if (horizonMs > 0) {
    const firstAfter = nonSelf.find((m) => {
      const createdMs = Date.parse(m.createdAt);
      return Number.isFinite(createdMs) && createdMs > horizonMs;
    });
    if (firstAfter !== undefined) return firstAfter.id;
  }

  const count = Math.max(1, Math.min(conversation.unreadCount || 1, nonSelf.length));
  return nonSelf[nonSelf.length - count]?.id ?? null;
}

interface ThreadPaneProps {
  readonly tenantId: string | null;
  readonly selfMri: string | null;
  readonly conversation: Conversation | null;
  readonly activeAccount: Account | null;
  readonly activeAccountColor?: string | undefined;
  readonly messages: ReadonlyArray<DisplayMessage>;
  readonly outboxItems?: ReadonlyArray<OutboxItem> | undefined;
  readonly jumpRequest?: JumpToMessageRequest | null | undefined;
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
  readonly onJumpRequestHandled?: ((seq: number) => void) | undefined;
  readonly onSearchInConversation?:
    | ((
        tenantId: string,
        conversationId: string,
        query: string,
      ) => Promise<ReadonlyArray<SearchResult>>)
    | undefined;
  readonly onLookupProfile?:
    | ((target: {
        readonly tenantId: string;
        readonly mri: string;
        readonly displayName: string;
        readonly email: string | null;
      }) => Promise<UserProfile | null>)
    | undefined;
  readonly onStartDirectChat?: ((tenantId: string, mri: string) => Promise<void>) | undefined;
  readonly onUndoOutboxItem?: ((item: OutboxItem) => void) | undefined;
  readonly onSendNowOutboxItem?: ((id: string) => void) | undefined;
  readonly onRetryOutboxItem?: ((id: string) => void) | undefined;
  readonly onDiscardOutboxItem?: ((id: string) => void) | undefined;
  readonly onSetReplyTo: (message: Message | null) => void;
  readonly onOpenThread: (message: Message | null) => void;
  readonly onOpenForward: (message: Message) => void;
  readonly onSendMessage: (payload: {
    readonly html: string;
    readonly plainText: string;
    readonly mentions: ReadonlyArray<MessageMention>;
    readonly subject?: string | undefined;
    readonly rootMessageId?: string | undefined;
    readonly immediate?: boolean | undefined;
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
  outboxItems = [],
  jumpRequest = null,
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
  onJumpRequestHandled,
  onSearchInConversation,
  onLookupProfile,
  onStartDirectChat,
  onUndoOutboxItem,
  onSendNowOutboxItem,
  onRetryOutboxItem,
  onDiscardOutboxItem,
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
  const [senderCard, setSenderCard] = useState<{
    readonly conversationKey: string;
    readonly target: SenderCardTarget;
  } | null>(null);
  const [hoveredLinkState, setHoveredLinkState] = useState<{
    readonly conversationId: string;
    readonly threadRootId: string | null;
    readonly messagesRef: ReadonlyArray<Message>;
    readonly repliesRef: ReadonlyArray<Message>;
    readonly href: string;
  } | null>(null);
  const [editingState, setEditingState] = useState<{
    readonly conversationKey: string;
    readonly messageId: string;
  } | null>(null);
  const [highlightedState, setHighlightedState] = useState<{
    readonly conversationKey: string;
    readonly messageId: string;
  } | null>(null);
  const [anchoredUnread, setAnchoredUnread] = useState<{
    readonly conversationKey: string;
    readonly messageId: string;
    readonly count: number;
    readonly dismissed: boolean;
  } | null>(null);
  const [findState, setFindState] = useState<{
    readonly conversationKey: string;
    readonly open: boolean;
    readonly query: string;
    readonly activeIndex: number;
    readonly remoteHits: ReadonlyArray<{
      readonly id: string;
      readonly createdAt: string;
      readonly openThread: boolean;
    }>;
    readonly searching: boolean;
  }>({
    conversationKey: "",
    open: false,
    query: "",
    activeIndex: 0,
    remoteHits: [],
    searching: false,
  });
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const dragDepthRef = useRef(0);
  const composerRef = useRef<MessageComposerHandle>(null);
  const threadComposerRef = useRef<MessageComposerHandle>(null);
  const listRef = useRef<LegendListRef>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const pendingJumpRef = useRef<{
    readonly conversationKey: string;
    readonly messageId: string;
    readonly openThread: boolean;
    attempts: number;
  } | null>(null);
  const lastHandledJumpSeqRef = useRef<number>(-1);

  const nowMillis = useNowMillis();
  const transcript = useMemo(() => buildTranscript(messages, nowMillis), [messages, nowMillis]);
  const activeConversationKey =
    conversation === null ? null : `${conversation.tenantId}:${conversation.id}`;
  const activeThreadRootId = threadRoot?.id ?? null;
  const messagesBelongToConversation =
    conversation !== null &&
    messages.length > 0 &&
    messages[0]?.tenantId === conversation.tenantId &&
    messages[0]?.conversationId === conversation.id;

  const findOpen = findState.open && findState.conversationKey === activeConversationKey;
  const findQuery = findOpen ? findState.query : "";
  const activeEditingMessageId =
    editingState !== null && editingState.conversationKey === activeConversationKey
      ? editingState.messageId
      : null;
  const highlightedMessageId =
    highlightedState !== null && highlightedState.conversationKey === activeConversationKey
      ? highlightedState.messageId
      : null;
  const activeSenderCard =
    senderCard !== null && senderCard.conversationKey === activeConversationKey
      ? senderCard.target
      : null;

  const computedUnreadMessageId = useMemo(
    () =>
      messagesBelongToConversation ? computeFirstUnreadMessageId(conversation, messages) : null,
    [conversation, messages, messagesBelongToConversation],
  );

  const computedUnreadCount = Math.max(1, conversation?.unreadCount ?? 1);
  if (
    activeConversationKey !== null &&
    computedUnreadMessageId !== null &&
    (anchoredUnread === null ||
      anchoredUnread.conversationKey !== activeConversationKey ||
      anchoredUnread.messageId !== computedUnreadMessageId ||
      (!anchoredUnread.dismissed && anchoredUnread.count !== computedUnreadCount))
  ) {
    setAnchoredUnread({
      conversationKey: activeConversationKey,
      messageId: computedUnreadMessageId,
      count: computedUnreadCount,
      dismissed: false,
    });
  } else if (
    anchoredUnread !== null &&
    (activeConversationKey === null ||
      (anchoredUnread.conversationKey !== activeConversationKey &&
        computedUnreadMessageId === null))
  ) {
    setAnchoredUnread(null);
  }

  const sameConversationAnchor =
    anchoredUnread !== null && anchoredUnread.conversationKey === activeConversationKey
      ? anchoredUnread
      : null;
  const firstUnreadMessageId = sameConversationAnchor?.dismissed
    ? null
    : (computedUnreadMessageId ?? sameConversationAnchor?.messageId ?? null);
  const unreadBannerCount = Math.max(
    conversation?.unreadCount ?? 0,
    sameConversationAnchor?.count ?? 0,
  );
  const conversationIsUnread =
    conversation !== null && (conversation.isUnread || conversation.unreadCount > 0);

  const dismissAnchoredUnread = useCallback(() => {
    if (activeConversationKey === null || firstUnreadMessageId === null) {
      setAnchoredUnread(null);
      return;
    }
    setAnchoredUnread({
      conversationKey: activeConversationKey,
      messageId: firstUnreadMessageId,
      count: unreadBannerCount,
      dismissed: true,
    });
  }, [activeConversationKey, firstUnreadMessageId, unreadBannerCount]);

  const handleDismissUnread = useCallback(() => {
    dismissAnchoredUnread();
    if (conversationIsUnread) {
      onToggleRead();
    }
  }, [conversationIsUnread, dismissAnchoredUnread, onToggleRead]);

  useEffect(() => {
    if (firstUnreadMessageId === null) return;
    const onShiftEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && event.shiftKey) {
        dismissAnchoredUnread();
      }
    };
    window.addEventListener("keydown", onShiftEscape);
    return () => window.removeEventListener("keydown", onShiftEscape);
  }, [dismissAnchoredUnread, firstUnreadMessageId]);

  const findMatches = useMemo(() => {
    const trimmed = findQuery.trim().toLowerCase();
    if (trimmed.length === 0) return [];
    const byId = new Map<
      string,
      { readonly id: string; readonly createdAtMs: number; readonly openThread: boolean }
    >();
    if (messagesBelongToConversation) {
      for (const msg of messages) {
        if (msg.deleted) continue;
        const haystack = `${msg.subject ?? ""} ${msg.plainText}`.toLowerCase();
        if (haystack.includes(trimmed)) {
          byId.set(msg.id, {
            id: msg.id,
            createdAtMs: Date.parse(msg.createdAt) || 0,
            openThread: false,
          });
        }
      }
    }
    for (const hit of findState.remoteHits) {
      const existing = byId.get(hit.id);
      if (existing === undefined) {
        byId.set(hit.id, {
          id: hit.id,
          createdAtMs: Date.parse(hit.createdAt) || 0,
          openThread: hit.openThread,
        });
      } else if (hit.openThread && !existing.openThread) {
        byId.set(hit.id, { ...existing, openThread: true });
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [findQuery, findState.remoteHits, messages, messagesBelongToConversation]);

  const flashHighlight = useCallback(
    (messageId: string) => {
      if (activeConversationKey === null) return;
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      setHighlightedState({ conversationKey: activeConversationKey, messageId });
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedState(null);
        highlightTimerRef.current = null;
      }, 1800);
    },
    [activeConversationKey],
  );

  const jumpToMessage = useCallback(
    (messageId: string, openThread = false) => {
      if (activeConversationKey === null) return;
      if (messagesBelongToConversation) {
        const idx = transcript.findIndex((row) => row.message.id === messageId);
        if (idx >= 0) {
          pendingJumpRef.current = null;
          listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.4 });
          flashHighlight(messageId);
          if (openThread) {
            const targetRow = transcript[idx];
            if (targetRow) onOpenThread(targetRow.message);
          }
          return;
        }
      }
      pendingJumpRef.current = {
        conversationKey: activeConversationKey,
        messageId,
        openThread,
        attempts: 0,
      };
      if (messagesBelongToConversation && hasMoreMessages && onLoadOlderMessages) {
        pendingJumpRef.current.attempts = 1;
        onLoadOlderMessages();
      }
    },
    [
      activeConversationKey,
      flashHighlight,
      hasMoreMessages,
      messagesBelongToConversation,
      onLoadOlderMessages,
      onOpenThread,
      transcript,
    ],
  );

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (
      jumpRequest === null ||
      conversation === null ||
      activeConversationKey === null ||
      jumpRequest.conversationId !== conversation.id ||
      jumpRequest.seq === lastHandledJumpSeqRef.current
    ) {
      return;
    }
    lastHandledJumpSeqRef.current = jumpRequest.seq;
    pendingJumpRef.current = {
      conversationKey: activeConversationKey,
      messageId: jumpRequest.messageId,
      openThread: jumpRequest.openThread ?? false,
      attempts: 0,
    };
    onJumpRequestHandled?.(jumpRequest.seq);
  }, [activeConversationKey, conversation, jumpRequest, onJumpRequestHandled]);

  useEffect(() => {
    const pending = pendingJumpRef.current;
    if (pending === null) return;
    if (pending.conversationKey !== activeConversationKey) {
      pendingJumpRef.current = null;
      return;
    }
    if (!messagesBelongToConversation) {
      return;
    }
    const idx = transcript.findIndex((row) => row.message.id === pending.messageId);
    if (idx >= 0) {
      const targetId = pending.messageId;
      const shouldOpenThread = pending.openThread;
      const targetRow = transcript[idx];
      const timer = window.setTimeout(() => {
        if (pendingJumpRef.current === pending) {
          pendingJumpRef.current = null;
        }
        listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.4 });
        flashHighlight(targetId);
        if (shouldOpenThread && targetRow) {
          onOpenThread(targetRow.message);
        }
      }, 20);
      return () => window.clearTimeout(timer);
    }
    if (hasMoreMessages && !loadingOlderMessages && onLoadOlderMessages && pending.attempts < 5) {
      pending.attempts += 1;
      onLoadOlderMessages();
    } else if (!hasMoreMessages || pending.attempts >= 5) {
      pendingJumpRef.current = null;
    }
    return undefined;
  }, [
    activeConversationKey,
    flashHighlight,
    hasMoreMessages,
    loadingOlderMessages,
    messagesBelongToConversation,
    onLoadOlderMessages,
    onOpenThread,
    transcript,
  ]);

  useEffect(() => {
    if (conversation === null || activeConversationKey === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFindState((prev) => ({
          conversationKey: activeConversationKey,
          open: true,
          query: prev.conversationKey === activeConversationKey ? prev.query : "",
          activeIndex: 0,
          remoteHits: prev.conversationKey === activeConversationKey ? prev.remoteHits : [],
          searching: false,
        }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeConversationKey, conversation]);

  useEffect(() => {
    if (!findOpen || conversation === null || activeConversationKey === null) return;
    const trimmed = findQuery.trim();
    if (trimmed.length < 2 || !onSearchInConversation) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setFindState((prev) =>
        prev.conversationKey === activeConversationKey ? { ...prev, searching: true } : prev,
      );
      void onSearchInConversation(conversation.tenantId, conversation.id, trimmed).then((hits) => {
        if (cancelled) return;
        const remoteHits = hits.map((hit) => ({
          id: hit.rootMessageId ?? hit.messageId,
          createdAt: hit.createdAt,
          openThread: hit.rootMessageId !== null,
        }));
        setFindState((prev) =>
          prev.conversationKey === activeConversationKey && prev.query.trim() === trimmed
            ? { ...prev, remoteHits, searching: false }
            : prev,
        );
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeConversationKey, conversation, findOpen, findQuery, onSearchInConversation]);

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

  const mainOutboxItems = useMemo(
    () =>
      conversation === null
        ? []
        : outboxItems.filter(
            (item) =>
              item.tenantId === conversation.tenantId &&
              item.conversationId === conversation.id &&
              item.rootMessageId === null,
          ),
    [conversation, outboxItems],
  );

  const threadOutboxItems = useMemo(
    () =>
      conversation === null || threadRoot === null
        ? []
        : outboxItems.filter(
            (item) =>
              item.tenantId === conversation.tenantId &&
              item.conversationId === conversation.id &&
              item.rootMessageId === threadRoot.id,
          ),
    [conversation, outboxItems, threadRoot],
  );

  if (conversation === null || activeConversationKey === null) {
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
  const accountMismatch =
    activeAccount !== null && conversation.tenantId !== activeAccount.tenantId;
  const otherPresence = conversation.otherMri ? presenceByMri[conversation.otherMri] : undefined;
  const subtitle = subtitleFor(conversation, otherPresence);
  const unread = conversation.isUnread || conversation.unreadCount > 0;

  const handleOpenSenderCard = (anchor: {
    readonly mri: string;
    readonly displayName: string;
    readonly isSelf: boolean;
    readonly x: number;
    readonly y: number;
  }) => {
    const member = conversation.members.find((m) => m.mri === anchor.mri);
    setSenderCard({
      conversationKey: activeConversationKey,
      target: {
        tenantId: conversation.tenantId,
        mri: anchor.mri,
        displayName: anchor.displayName,
        email: member?.email ?? null,
        isSelf: anchor.isSelf,
        anchorX: anchor.x,
        anchorY: anchor.y,
      },
    });
  };

  const handleEditLastMessage = () => {
    if (latestSelfMessageId === null) return;
    setEditingState({ conversationKey: activeConversationKey, messageId: latestSelfMessageId });
    const idx = transcript.findIndex((row) => row.message.id === latestSelfMessageId);
    if (idx >= 0) {
      listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.5 });
    }
  };

  const handleFindQueryChange = (nextQuery: string) => {
    setFindState({
      conversationKey: activeConversationKey,
      open: true,
      query: nextQuery,
      activeIndex: 0,
      remoteHits: [],
      searching: false,
    });
    const trimmed = nextQuery.trim().toLowerCase();
    if (trimmed.length > 0 && messagesBelongToConversation) {
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const m = messages[i]!;
        if (m.deleted) continue;
        if (`${m.subject ?? ""} ${m.plainText}`.toLowerCase().includes(trimmed)) {
          jumpToMessage(m.id);
          break;
        }
      }
    }
  };

  const handleStepFind = (delta: number) => {
    if (findMatches.length === 0) return;
    const currentIdx = findState.activeIndex % findMatches.length;
    const nextIdx = (currentIdx + delta + findMatches.length) % findMatches.length;
    setFindState((prev) => ({ ...prev, activeIndex: nextIdx }));
    const target = findMatches[nextIdx];
    if (target !== undefined) jumpToMessage(target.id, target.openThread);
  };

  const handleCloseFind = () => {
    setFindState({
      conversationKey: activeConversationKey,
      open: false,
      query: "",
      activeIndex: 0,
      remoteHits: [],
      searching: false,
    });
  };

  const handleUndoMainOutbox = (item: OutboxItem) => {
    onUndoOutboxItem?.(item);
    composerRef.current?.restoreDraft({
      html: item.html,
      subject: item.subject,
      mentions: item.mentions,
    });
  };

  const handleUndoThreadOutbox = (item: OutboxItem) => {
    onUndoOutboxItem?.(item);
    threadComposerRef.current?.restoreDraft({
      html: item.html,
      subject: item.subject,
      mentions: item.mentions,
    });
  };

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
  const clampedFindIndex =
    findMatches.length > 0 ? Math.min(findState.activeIndex, findMatches.length - 1) : 0;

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
            <IconButton
              label="Find in chat"
              active={findOpen}
              onClick={() => {
                if (findOpen) handleCloseFind();
                else {
                  setFindState({
                    conversationKey: activeConversationKey,
                    open: true,
                    query: "",
                    activeIndex: 0,
                    remoteHits: [],
                    searching: false,
                  });
                }
              }}
            >
              <SearchIcon {...ICON} />
            </IconButton>
            <IconButton
              label={unread ? "Mark read" : "Mark unread"}
              onClick={() => {
                if (unread) dismissAnchoredUnread();
                else setAnchoredUnread(null);
                onToggleRead();
              }}
            >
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
              <div className="mt-2 space-y-1 border-t border-hairline pt-2">
                {pinnedMessages.map((pinned) => (
                  <div
                    key={pinned.id}
                    className="flex items-start justify-between gap-2 text-label"
                  >
                    <button
                      type="button"
                      data-jump-pinned={pinned.id}
                      onClick={() => {
                        setPinnedOpen(false);
                        jumpToMessage(pinned.id);
                      }}
                      className="min-w-0 flex-1 rounded-clip px-1 py-0.5 text-left transition-colors hover:bg-soft"
                    >
                      <span className="font-medium text-fg">{pinned.fromDisplayName}</span>
                      <span className="mx-1.5 text-muted">·</span>
                      <span className="text-fg-read">
                        {pinned.subject
                          ? `${pinned.subject}: ${pinned.plainText}`
                          : pinned.plainText}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onTogglePin(pinned.id, false)}
                      className="shrink-0 px-1 py-0.5 text-meta text-secondary hover:text-fg"
                    >
                      Unpin
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {firstUnreadMessageId !== null ? (
          <div
            data-unread-banner=""
            className="flex shrink-0 items-center justify-between border-b border-hairline bg-faint px-reader py-1.5 text-meta"
          >
            <button
              type="button"
              onClick={() => jumpToMessage(firstUnreadMessageId)}
              className="inline-flex items-center gap-1.5 font-medium text-fg transition-colors hover:underline"
            >
              <ArrowUpIcon size={12} strokeWidth={2.2} className="text-icon" />
              <span>
                {unreadBannerCount > 1
                  ? `Jump to ${unreadBannerCount} unread messages`
                  : "Jump to unread"}
              </span>
            </button>
            <button
              type="button"
              onClick={handleDismissUnread}
              className="text-meta text-secondary transition-colors hover:text-fg"
            >
              {conversationIsUnread ? "Mark read" : "Clear divider"}
            </button>
          </div>
        ) : null}

        <div
          className="relative min-h-0 flex-1 px-5"
          onScrollCapture={() => setHoveredLinkState(null)}
        >
          {findOpen ? (
            <InChatFindBar
              query={findQuery}
              matchCount={findMatches.length}
              activeIndex={clampedFindIndex}
              searching={findState.searching}
              onQueryChange={handleFindQueryChange}
              onStep={handleStepFind}
              onClose={handleCloseFind}
            />
          ) : null}

          {transcript.length === 0 ? (
            <div className="flex h-full items-end px-2 pb-3 text-ui text-secondary">
              {isChannel ? "No posts in this channel yet." : "No messages yet."}
            </div>
          ) : (
            <LegendList
              ref={listRef}
              key={activeConversationKey}
              data={transcript}
              keyExtractor={(row) => row.message.id}
              estimatedItemSize={64}
              extraData={{
                nowMillis,
                selfMri,
                latestSelfMessageId,
                firstUnreadMessageId,
                highlightedMessageId,
                findQuery,
                activeEditingMessageId,
              }}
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
                  unreadDivider={row.message.id === firstUnreadMessageId}
                  highlighted={row.message.id === highlightedMessageId}
                  highlightQuery={findQuery.trim().length > 0 ? findQuery : undefined}
                  editing={row.message.id === activeEditingMessageId}
                  isChannel={isChannel}
                  isDirectChat={conversation.kind === "dm"}
                  showSeenState={
                    row.message.id === latestSelfMessageId && row.message.readByCount > 1
                  }
                  onOpenImage={openImage}
                  onHoverLink={setHoveredLink}
                  onJumpToMessage={jumpToMessage}
                  onOpenSenderCard={handleOpenSenderCard}
                  onStartEdit={(messageId) =>
                    setEditingState({ conversationKey: activeConversationKey, messageId })
                  }
                  onEndEdit={(refocus) => {
                    setEditingState(null);
                    if (refocus) composerRef.current?.focus();
                  }}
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

        {onUndoOutboxItem && onSendNowOutboxItem && onRetryOutboxItem && onDiscardOutboxItem ? (
          <OutboxTray
            items={mainOutboxItems}
            onUndo={handleUndoMainOutbox}
            onSendNow={onSendNowOutboxItem}
            onRetry={onRetryOutboxItem}
            onDiscard={onDiscardOutboxItem}
          />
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
          onEditLastMessage={latestSelfMessageId !== null ? handleEditLastMessage : undefined}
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

          {onUndoOutboxItem && onSendNowOutboxItem && onRetryOutboxItem && onDiscardOutboxItem ? (
            <OutboxTray
              items={threadOutboxItems}
              compact
              onUndo={handleUndoThreadOutbox}
              onSendNow={onSendNowOutboxItem}
              onRetry={onRetryOutboxItem}
              onDiscard={onDiscardOutboxItem}
            />
          ) : null}

          <MessageComposer
            ref={threadComposerRef}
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

      {activeSenderCard !== null && onLookupProfile && onStartDirectChat ? (
        <SenderCardPopover
          key={activeSenderCard.mri}
          target={activeSenderCard}
          presence={presenceByMri[activeSenderCard.mri]}
          accountMismatch={accountMismatch}
          onLookupProfile={onLookupProfile}
          onStartDirectChat={onStartDirectChat}
          onClose={() => setSenderCard(null)}
        />
      ) : null}

      {gallery !== null ? (
        <ImageViewer gallery={gallery} onStep={stepGallery} onClose={() => setGallery(null)} />
      ) : null}
    </main>
  );
}
