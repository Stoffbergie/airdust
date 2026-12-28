import { toast } from "@ui-sdk/react/toast";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

import { callDaemonRpc, callDaemonRpcAtRevision } from "@airdust/client-runtime/daemonClient";
import type { ChannelDetailsView, ChatMessageView } from "@airdust/contracts";

import { keepUnchanged } from "./keepUnchanged.ts";
import { noteShownRevision } from "./messageEdits.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { FocusedChatMessage } from "./workspaceTypes.ts";

const FIRST_TIMELINE_LENGTH = 60;
const OLDER_MESSAGES_STEP = 50;

interface LoadedThread {
  readonly parentId: string;
  readonly messages: ReadonlyArray<ChatMessageView>;
  readonly revision: number;
}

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
  /** The thread that the first message of the open one is a reply in, loaded to go on to at once. */
  readonly olderThread: Omit<LoadedThread, "revision"> | undefined;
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
  olderThread: undefined,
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

async function readThread(
  channelId: string,
  parentId: string | null | undefined,
): Promise<LoadedThread | undefined> {
  if (typeof parentId !== "string") return undefined;
  const params = { channelId, parentId, includeParent: true };
  return { parentId, ...(await readMessages("chat.getThread", params)) };
}

async function readThreadAndOlder(channelId: string, parentId: string | null) {
  const thread = await readThread(channelId, parentId);
  const firstMessage = thread?.messages.find(({ id }) => id === parentId);
  return { thread, olderThread: await readThread(channelId, firstMessage?.parentId) };
}

/**
 * Tells whether there are more messages than a limit, or than it takes to include an opened one.
 * The extra one that says so is left out, unless it has replies: nothing else would tell of them. A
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
  const hasMoreStored = messages.length > limit && reachedIndex !== 0;
  const shown = messages.filter(
    (message) => !hasMoreStored || message !== oldestFirst[0] || message.replyCount > 0,
  );
  return { messages: shown, hasMoreStored };
}

async function fetchChat(
  visit: ChatVisit,
  { limit, revision }: { readonly limit: number; readonly revision: number },
): Promise<LoadedChatBundle> {
  const { channelId, threadParentId, openedMessage, reachesBackToMs } = visit;
  const askedAtMs = performance.now();
  const reachesMessageId = openedMessage?.threadParentId ?? openedMessage?.messageId;
  const [stored, details, { thread, olderThread }] = await Promise.all([
    readMessages("chat.getStream", {
      channelId,
      limit: limit + 1,
      reachesMessageId,
      reachesBackToMs,
    }),
    callDaemonRpc<ChannelDetailsView | null>("chat.getDetails", { channelId }),
    readThreadAndOlder(channelId, threadParentId),
  ]);
  const reach = { messageId: reachesMessageId, backToMs: reachesBackToMs };
  return {
    revision,
    storeRevision: Math.min(
      stored.revision,
      thread?.revision ?? stored.revision,
      olderThread?.revision ?? stored.revision,
    ),
    askedAtMs,
    visitId: visit.id,
    openedMessage,
    reachesBackToMs,
    ...takeNewestMessages(stored.messages, limit, reach),
    threadParentId,
    details,
    thread: thread?.messages ?? [],
    olderThread: olderThread && {
      parentId: olderThread.parentId,
      messages: olderThread.messages,
    },
  };
}

/** Reads a conversation, without its open thread when that fails while nothing is shown yet. */
async function fetchVisit(
  visit: ChatVisit,
  reach: Parameters<typeof fetchChat>[1],
  isShown: () => boolean,
): Promise<LoadedChatBundle> {
  try {
    return await fetchChat(visit, reach);
  } catch (err) {
    if (visit.threadParentId === null || isShown()) throw err;
    return fetchChat({ ...visit, threadParentId: null }, reach);
  }
}

/** Returns the shown conversation itself when reading it again brought nothing new to draw. */
function keepShownChat(shown: LoadedChatBundle, read: LoadedChatBundle): LoadedChatBundle {
  const next = {
    ...read,
    messages: keepUnchanged(shown.messages, read.messages),
    thread: keepUnchanged(shown.thread, read.thread),
    olderThread: keepUnchanged(shown.olderThread, read.olderThread),
    details: keepUnchanged(shown.details, read.details),
  };
  const isSame =
    next.messages === shown.messages &&
    next.thread === shown.thread &&
    next.olderThread === shown.olderThread &&
    next.details === shown.details &&
    next.hasMoreStored === shown.hasMoreStored &&
    next.visitId === shown.visitId &&
    next.openedMessage === shown.openedMessage &&
    next.reachesBackToMs === shown.reachesBackToMs &&
    next.threadParentId === shown.threadParentId;
  return isSame ? shown : next;
}

function findThread(
  { threadParentId, thread, olderThread }: LoadedChatBundle,
  parentId: string | null,
): ReadonlyArray<ChatMessageView> {
  if (threadParentId === parentId) return thread;
  return olderThread?.parentId === parentId ? olderThread.messages : [];
}

/** Whether a conversation is shown without anything of its open thread, which failed to load. */
function lacksFailedThread(
  shown: LoadedChatBundle,
  parentId: string | null,
  failedVisit: ChatVisit | undefined,
): boolean {
  if (shown.details === null || failedVisit?.threadParentId !== parentId) return false;
  return shown.threadParentId !== parentId && findThread(shown, parentId).length === 0;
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
  /** Whether nothing of the open thread is there to show, because reading it failed. */
  readonly hasThreadFailed: boolean;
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
 * what is stored then, because it may have been read elsewhere in the meantime. When a load fails,
 * what is shown stays as it is until the next one, and a new visit starts without its thread.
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
  const isShown = useEffectEvent(() => loaded.visitId === id);
  const showRead = useEffectEvent((read: LoadedChatBundle) => {
    const next = keepShownChat(loaded, read);
    if (next === loaded) noteShownRevision(read.storeRevision, read.askedAtMs);
    else setLoaded(next);
  });

  useEffect(() => {
    if (request.visit.id.length === 0) return;
    let active = true;
    void fetchVisit(request.visit, request.reach, isShown)
      .then((bundle) => {
        if (!active) return;
        showRead(bundle);
        const isWhole = bundle.threadParentId === request.visit.threadParentId;
        setFailedRequest(bundle.details === null || !isWhole ? request : undefined);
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
    threadMessages: findThread(current, threadParentId),
    details: current.details,
    loading: {
      visitId: id,
      hasFailed: failedRequest !== undefined,
      hasThreadFailed: lacksFailedThread(current, threadParentId, failedRequest?.visit),
      isTrying: failedRequest !== request,
      tryAgain,
    },
    isCurrentVisitLoaded:
      current.details !== null &&
      current.reachesBackToMs === reachesBackToMs &&
      current.threadParentId === threadParentId,
    hasOlderMessages: current.hasMoreStored || current.details?.hasOlderMessages === true,
    loadOlderMessages,
  };
}
