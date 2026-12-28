import { toast } from "@ui-sdk/react/toast";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

import { callDaemonRpc, callDaemonRpcAtRevision } from "@airdust/client-runtime/daemonClient";
import type { ChannelDetailsView, ChatMessageView } from "@airdust/contracts";

import { chatDraftKey } from "./chatDelivery.ts";
import { keepUnchanged } from "./keepUnchanged.ts";
import { noteShownRevision } from "./messageEdits.ts";
import { forgetAccepted } from "./sendReply.ts";
import { settleStoredTexts } from "./storedTexts.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { FocusedChatMessage } from "./workspaceTypes.ts";

const FIRST_TIMELINE_LENGTH = 60;
const OLDER_MESSAGES_STEP = 50;

interface LoadedChatBundle {
  readonly revision: number;
  /** Everything the daemon stored up to this revision is in the messages. */
  readonly storeRevision: number;
  readonly askedAtMs: number;
  readonly visitId: string;
  readonly openedMessage: FocusedChatMessage | null;
  readonly reachesBackToMs: number | undefined;
  readonly messages: ReadonlyArray<ChatMessageView>;
  /** Whether earlier messages can be shown without downloading them. */
  readonly hasMoreStored: boolean;
  readonly threadParentId: string | null;
  /** The message the open thread hangs under, then its replies. */
  readonly thread: ReadonlyArray<ChatMessageView>;
  readonly details: ChannelDetailsView | null;
}

const EMPTY_CHAT: LoadedChatBundle = {
  revision: -1,
  storeRevision: -1,
  askedAtMs: -1,
  visitId: "",
  openedMessage: null,
  reachesBackToMs: undefined,
  messages: [],
  hasMoreStored: false,
  threadParentId: null,
  thread: [],
  details: null,
};

/** A conversation that is looked at from one place in the app, until another one is. */
export interface ChatVisit {
  /** Different for the same conversation in another place. Empty while none is open. */
  readonly id: string;
  readonly channelId: string;
  readonly threadParentId: string | null;
  readonly openedMessage: FocusedChatMessage | null;
  /** When a message was written that has to be among the first ones shown. */
  readonly reachesBackToMs?: number | undefined;
}

async function readMessages(method: string, params: Record<string, unknown>) {
  const { result, revision } = await callDaemonRpcAtRevision(method, params);
  return { messages: result as ReadonlyArray<ChatMessageView>, revision };
}

/**
 * Keeps the newest messages up to a limit, or as many as it takes to include an opened one. A
 * message that waits to be sent can stand below newer ones.
 */
function takeNewestMessages(
  messages: ReadonlyArray<ChatMessageView>,
  limit: number,
  reach: { readonly messageId: string | undefined; readonly backToMs: number | undefined },
): Pick<LoadedChatBundle, "messages" | "hasMoreStored"> {
  const { messageId, backToMs = Infinity } = reach;
  const oldestFirst = messages.toSorted((a, b) => a.createdAt - b.createdAt);
  const reachedIndex = oldestFirst.findIndex(
    (message) => message.id === messageId || message.createdAt >= backToMs,
  );
  const countToReached = reachedIndex === -1 ? 0 : messages.length - reachedIndex;
  const newest = new Set(oldestFirst.slice(-Math.max(limit, countToReached)));
  const shown = messages.filter((message) => newest.has(message));
  return { messages: shown, hasMoreStored: messages.length > shown.length };
}

async function fetchChat(
  visit: ChatVisit,
  { limit, revision }: { readonly limit: number; readonly revision: number },
): Promise<LoadedChatBundle> {
  const { channelId, threadParentId, openedMessage, reachesBackToMs } = visit;
  await Promise.all([
    settleStoredTexts(channelId),
    threadParentId === null ? undefined : settleStoredTexts(channelId, threadParentId),
  ]);
  const askedAtMs = performance.now();
  const reachesMessageId = openedMessage?.threadParentId ?? openedMessage?.messageId;
  const [stored, details, thread] = await Promise.all([
    readMessages("chat.getStream", {
      channelId,
      limit: limit + 1,
      reachesMessageId,
      reachesBackToMs,
    }),
    callDaemonRpc<ChannelDetailsView | null>("chat.getDetails", { channelId }),
    threadParentId === null
      ? undefined
      : readMessages("chat.getThread", {
          channelId,
          parentId: threadParentId,
          includeParent: true,
        }),
  ]);
  const reach = { messageId: reachesMessageId, backToMs: reachesBackToMs };
  const newest = takeNewestMessages(stored.messages, limit, reach);
  return {
    revision,
    storeRevision: Math.min(stored.revision, thread?.revision ?? stored.revision),
    askedAtMs,
    visitId: visit.id,
    openedMessage,
    reachesBackToMs,
    ...newest,
    threadParentId,
    details,
    thread: thread?.messages ?? [],
  };
}

/** Returns the shown conversation itself when reading it again brought nothing new to draw. */
function keepShownChat(shown: LoadedChatBundle, read: LoadedChatBundle): LoadedChatBundle {
  const next = {
    ...read,
    messages: keepUnchanged(shown.messages, read.messages),
    thread: keepUnchanged(shown.thread, read.thread),
    details: keepUnchanged(shown.details, read.details),
  };
  const isSame =
    next.messages === shown.messages &&
    next.thread === shown.thread &&
    next.details === shown.details &&
    next.hasMoreStored === shown.hasMoreStored &&
    next.visitId === shown.visitId &&
    next.openedMessage === shown.openedMessage &&
    next.reachesBackToMs === shown.reachesBackToMs &&
    next.threadParentId === shown.threadParentId;
  return isSame ? shown : next;
}

/** Lets go of what was kept until the conversation was read again, when that brought nothing new. */
function noteReadAgain({ channelId, threadParentId }: ChatVisit, read: LoadedChatBundle): void {
  noteShownRevision(read.storeRevision, read.askedAtMs);
  forgetAccepted(chatDraftKey(channelId), read.askedAtMs);
  if (threadParentId !== null) {
    forgetAccepted(chatDraftKey(channelId, threadParentId), read.askedAtMs);
  }
}

/** Downloads earlier messages of a conversation, and says so when that failed. */
async function downloadOlderMessages(channelId: string): Promise<boolean> {
  try {
    await callDaemonRpc("chat.loadOlder", { channelId });
    return true;
  } catch (err) {
    toastRpcError(err, "Could not load earlier messages");
    return false;
  }
}

/**
 * How many messages to show during one visit to a conversation. Every visit starts over, and
 * opening another message during a visit never shows fewer, so the reader keeps their place.
 */
function useTimelineLimit(
  { id, openedMessage }: Pick<ChatVisit, "id" | "openedMessage">,
  shownCount: number,
) {
  const [reach, setReach] = useState({ id, openedMessage, limit: FIRST_TIMELINE_LENGTH });
  const isSameVisit = reach.id === id;
  if (!isSameVisit || reach.openedMessage !== openedMessage) {
    const limit = isSameVisit ? Math.max(reach.limit, shownCount) : FIRST_TIMELINE_LENGTH;
    setReach({ id, openedMessage, limit });
  }
  const showOlder = () => {
    const limit = Math.max(reach.limit, shownCount + OLDER_MESSAGES_STEP);
    setReach((latest) => (latest === reach ? { ...reach, limit } : latest));
  };
  return { limit: reach.limit, showOlder };
}

/**
 * Whether messages after an opened one still have to be downloaded before it can be shown. Says
 * once why an opened message is not there.
 */
function useUnreachedMessageNotice(
  loaded: LoadedChatBundle,
  openedMessage: FocusedChatMessage | null,
): boolean {
  const parentId = openedMessage?.threadParentId ?? null;
  const isReply = parentId !== null;
  const shownMessages = isReply ? loaded.thread : loaded.messages;
  const isInOtherThread = isReply && loaded.threadParentId !== parentId;
  const isAbsent =
    openedMessage !== null &&
    loaded.openedMessage === openedMessage &&
    !isInOtherThread &&
    !shownMessages.some((message) => message.id === openedMessage.messageId);
  const isUnreached = isAbsent && !isReply && loaded.details?.hasOlderMessages === true;
  const absentMessage = isAbsent ? openedMessage : null;
  useEffect(() => {
    if (absentMessage === null) return;
    toast(
      isUnreached
        ? "This message is further back. Show earlier messages to reach it."
        : "This message is no longer available.",
    );
  }, [absentMessage, isUnreached]);
  return isUnreached;
}

/** How reading a conversation goes for as long as there is nothing of it to show. */
export interface ChatLoading {
  readonly visitId: string;
  readonly hasFailed: boolean;
  /** Whether it is being read now, also after it failed. */
  readonly isTrying: boolean;
  readonly tryAgain: () => void;
}

/** Everything a load depends on, as one value that changes whenever it has to be done again. */
function useChatRequest(visit: ChatVisit, limit: number, revision: number) {
  const { id, channelId, threadParentId, openedMessage, reachesBackToMs } = visit;
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(
    () => ({
      visit: { id, channelId, threadParentId, openedMessage, reachesBackToMs },
      reach: { limit, revision },
      attempt,
    }),
    [id, channelId, threadParentId, openedMessage, reachesBackToMs, limit, revision, attempt],
  );
  return { request, tryAgain: () => setAttempt((prev) => prev + 1) };
}

/**
 * Keeps the open conversation loaded, and reaches further back when asked. Every visit starts from
 * what is stored then, because it may have been read elsewhere in the meantime.
 */
export function useChatLoader(visit: ChatVisit, revision: number) {
  const { id, channelId, threadParentId, openedMessage, reachesBackToMs } = visit;
  const [loaded, setLoaded] = useState<LoadedChatBundle>(EMPTY_CHAT);
  if (loaded !== EMPTY_CHAT && loaded.visitId !== id) setLoaded(EMPTY_CHAT);
  useEffect(() => {
    if (loaded !== EMPTY_CHAT) noteShownRevision(loaded.storeRevision, loaded.askedAtMs);
  }, [loaded]);
  const isUnreached = useUnreachedMessageNotice(loaded, openedMessage);
  const current = loaded.visitId === id ? loaded : EMPTY_CHAT;
  const { limit, showOlder } = useTimelineLimit(visit, current.messages.length);
  const { request, tryAgain } = useChatRequest(visit, limit, revision);
  const [failedRequest, setFailedRequest] = useState<typeof request>();
  if (failedRequest !== undefined && failedRequest.visit.id !== id) setFailedRequest(undefined);
  const showRead = useEffectEvent((read: LoadedChatBundle) => {
    const next = keepShownChat(loaded, read);
    if (next === loaded) noteReadAgain(visit, read);
    else setLoaded(next);
  });

  useEffect(() => {
    if (request.visit.id.length === 0) return;
    let active = true;
    void fetchChat(request.visit, request.reach)
      .then((bundle) => {
        if (!active) return;
        showRead(bundle);
        if (bundle.details === null) setFailedRequest(request);
      })
      .catch(() => {
        if (active) setFailedRequest(request);
      });
    return () => {
      active = false;
    };
  }, [request]);

  const loadOlderMessages = async (): Promise<void> => {
    const needsDownload = isUnreached || !current.hasMoreStored;
    const hasDownloaded = needsDownload && (await downloadOlderMessages(channelId));
    if (hasDownloaded || current.hasMoreStored) showOlder();
  };

  return {
    messages: current.messages,
    threadMessages: current.threadParentId === threadParentId ? current.thread : [],
    details: current.details,
    loading: {
      visitId: id,
      hasFailed: failedRequest !== undefined,
      isTrying: failedRequest !== request,
      tryAgain,
    },
    askedAtMs: current.askedAtMs,
    threadAskedAtMs:
      current.threadParentId === threadParentId ? current.askedAtMs : EMPTY_CHAT.askedAtMs,
    isCurrentVisitLoaded:
      current.details !== null &&
      current.reachesBackToMs === reachesBackToMs &&
      current.threadParentId === threadParentId,
    hasOlderMessages: current.hasMoreStored || current.details?.hasOlderMessages === true,
    loadOlderMessages,
  };
}
