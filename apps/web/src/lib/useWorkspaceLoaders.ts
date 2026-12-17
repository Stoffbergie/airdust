import { useCallback, useEffect, useRef, useState } from "react";

import { callDaemonRpc, subscribeDaemonEvents } from "@airdust/client-runtime/daemonClient";
import type {
  ChannelDetailsView,
  ChatMessageView,
  InboxItemView,
  MailThreadDetail,
  RsvpHorizonView,
  SnoozeContextView,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import type { ActiveModal, MailFolderSelection, NavSection } from "./workspaceTypes.ts";

export function useDaemonSnapshot() {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [daemonError, setDaemonError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  const refreshSnapshot = useCallback(async () => {
    try {
      const next = await callDaemonRpc<WorkspaceSnapshot>("workspace.snapshot");
      setSnapshot(next);
      setDaemonError(null);
    } catch (err) {
      setDaemonError(err instanceof Error ? err.message : "Unable to reach airdustd");
    }
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const next = await callDaemonRpc<WorkspaceSnapshot>("workspace.snapshot");
        if (active) {
          setSnapshot(next);
          setDaemonError(null);
        }
      } catch (err) {
        if (active) {
          setDaemonError(err instanceof Error ? err.message : "Unable to reach airdustd");
        }
      }
    };
    void load();
    const unsub = subscribeDaemonEvents((rev) => {
      if (active) setRevision(rev);
      void load();
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  return { snapshot, daemonError, revision, refreshSnapshot };
}

interface InboxItemDetailState {
  readonly revision: number;
  readonly mailDetail: MailThreadDetail | null;
  readonly rsvpHorizon: RsvpHorizonView | null;
  readonly chatChannelId: string;
  readonly chatMessages: ReadonlyArray<ChatMessageView>;
}

const EMPTY_INBOX_DETAIL: InboxItemDetailState = {
  revision: -1,
  mailDetail: null,
  rsvpHorizon: null,
  chatChannelId: "",
  chatMessages: [],
};

const mailDetailCache = new Map<string, MailThreadDetail>();

function cacheMailDetail(detail: MailThreadDetail | null): void {
  if (detail === null) return;
  if (mailDetailCache.size >= 30) {
    const oldest = mailDetailCache.keys().next().value;
    if (oldest !== undefined) mailDetailCache.delete(oldest);
  }
  mailDetailCache.set(detail.inboxId, detail);
}

/** Warms the in-memory mail detail cache on row hover or adjacent selection to avoid layout shift. */
export function prefetchMailDetail(inboxId: string): void {
  if (mailDetailCache.has(inboxId)) return;
  void callDaemonRpc<MailThreadDetail | null>("mail.getDetail", { inboxId })
    .then((detail) => cacheMailDetail(detail))
    .catch(() => {
      void 0;
    });
}

async function fetchInboxDetail(item: InboxItemView): Promise<Partial<InboxItemDetailState>> {
  if (item.kind === "mail") {
    const mailDetail = await callDaemonRpc<MailThreadDetail | null>("mail.getDetail", {
      inboxId: item.id,
    });
    cacheMailDetail(mailDetail);
    return { mailDetail };
  }
  if (item.kind === "calendar") {
    const rsvpHorizon = await callDaemonRpc<RsvpHorizonView | null>("calendar.getHorizon", {
      inviteId: item.id,
    });
    return { rsvpHorizon };
  }
  if (item.kind === "channel" && item.channelId !== undefined) {
    const chatMessages = await callDaemonRpc<ReadonlyArray<ChatMessageView>>("chat.getStream", {
      channelId: item.channelId,
    });
    return { chatChannelId: item.channelId, chatMessages };
  }
  return {};
}

export function useInboxItemLoader(
  selectedInboxItem: InboxItemView | null,
  revision: number,
  nextVisibleMailId?: string,
) {
  const [state, setState] = useState<InboxItemDetailState>(EMPTY_INBOX_DETAIL);

  useEffect(() => {
    if (nextVisibleMailId !== undefined) prefetchMailDetail(nextVisibleMailId);
  }, [nextVisibleMailId]);

  useEffect(() => {
    if (selectedInboxItem === null) return;
    let active = true;
    void fetchInboxDetail(selectedInboxItem)
      .then((patch) => {
        if (active) setState((prev) => ({ ...prev, ...patch, revision }));
      })
      .catch(() => {
        if (active) setState(EMPTY_INBOX_DETAIL);
      });
    return () => {
      active = false;
    };
  }, [selectedInboxItem, revision]);

  let activeMailDetail: MailThreadDetail | null = null;
  if (selectedInboxItem?.kind === "mail") {
    activeMailDetail =
      state.mailDetail?.inboxId === selectedInboxItem.id
        ? state.mailDetail
        : (mailDetailCache.get(selectedInboxItem.id) ?? null);
  }

  return {
    mailDetail: activeMailDetail,
    setMailDetail: (mailDetail: MailThreadDetail | null) => {
      cacheMailDetail(mailDetail);
      setState((prev) => ({ ...prev, mailDetail }));
    },
    rsvpHorizon:
      selectedInboxItem?.kind === "calendar" && state.rsvpHorizon?.inviteId === selectedInboxItem.id
        ? state.rsvpHorizon
        : null,
    setRsvpHorizon: (rsvpHorizon: RsvpHorizonView | null) =>
      setState((prev) => ({ ...prev, rsvpHorizon })),
    inboxChatMessages:
      selectedInboxItem?.kind === "channel" && selectedInboxItem.channelId === state.chatChannelId
        ? state.chatMessages
        : [],
  };
}

interface LoadedChatBundle {
  readonly revision: number;
  readonly channelId: string;
  readonly messages: ReadonlyArray<ChatMessageView>;
  readonly replies: ReadonlyArray<ChatMessageView>;
  readonly details: ChannelDetailsView | null;
}

const EMPTY_CHAT: LoadedChatBundle = {
  revision: -1,
  channelId: "",
  messages: [],
  replies: [],
  details: null,
};

/** Resolves the active thread parent consistently across the chat loader and thread drawer. */
export function resolveThreadParent(
  selectedParentId: string | null,
  messages: ReadonlyArray<{ readonly id: string; readonly replyCount: number }>,
): string | null {
  if (selectedParentId !== null && messages.some((m) => m.id === selectedParentId)) {
    return selectedParentId;
  }
  return messages.find((m) => m.replyCount > 0)?.id ?? messages[0]?.id ?? null;
}

async function fetchActiveChatBundle(
  channelId: string,
  parentId: string | null,
  revision: number,
): Promise<LoadedChatBundle> {
  const [messages, details] = await Promise.all([
    callDaemonRpc<ReadonlyArray<ChatMessageView>>("chat.getStream", { channelId }),
    callDaemonRpc<ChannelDetailsView | null>("chat.getDetails", { channelId }),
  ]);
  const threadTarget = resolveThreadParent(parentId, messages);
  const replies =
    threadTarget !== null
      ? await callDaemonRpc<ReadonlyArray<ChatMessageView>>("chat.getThread", {
          channelId,
          parentId: threadTarget,
        })
      : [];
  return { revision, channelId, messages, details, replies };
}

export function useChatLoader(options: {
  readonly section: NavSection;
  readonly activeChannelId: string;
  readonly activeThreadParentId: string | null;
  readonly revision: number;
}) {
  const [loaded, setLoaded] = useState<LoadedChatBundle>(EMPTY_CHAT);
  const activeChannelRef = useRef(options.activeChannelId);

  useEffect(() => {
    activeChannelRef.current = options.activeChannelId;
  }, [options.activeChannelId]);

  const refreshActiveChat = useCallback(async (channelId: string, parentId: string | null) => {
    if (channelId.length === 0) {
      setLoaded(EMPTY_CHAT);
      return;
    }
    try {
      const bundle = await fetchActiveChatBundle(channelId, parentId, -1);
      if (activeChannelRef.current === channelId) setLoaded(bundle);
    } catch {
      if (activeChannelRef.current === channelId) setLoaded(EMPTY_CHAT);
    }
  }, []);

  useEffect(() => {
    if (options.section !== "chats" || options.activeChannelId.length === 0) return;
    let active = true;
    void fetchActiveChatBundle(
      options.activeChannelId,
      options.activeThreadParentId,
      options.revision,
    )
      .then((bundle) => {
        if (active) setLoaded(bundle);
      })
      .catch(() => {
        if (active) setLoaded(EMPTY_CHAT);
      });
    return () => {
      active = false;
    };
  }, [options.section, options.activeChannelId, options.activeThreadParentId, options.revision]);

  const isCurrent =
    options.activeChannelId.length > 0 && loaded.channelId === options.activeChannelId;
  return {
    chatMessages: isCurrent ? loaded.messages : [],
    threadReplies: isCurrent ? loaded.replies : [],
    channelDetails: isCurrent ? loaded.details : null,
    refreshActiveChat,
  };
}

export function useSnoozeLoader(activeModal: ActiveModal, revision: number) {
  const [loaded, setLoaded] = useState<{
    readonly revision: number;
    readonly ctx: SnoozeContextView | null;
  }>({ revision: -1, ctx: null });
  useEffect(() => {
    if (activeModal !== "snooze") return;
    let active = true;
    void callDaemonRpc<SnoozeContextView>("inbox.snoozeContext")
      .then((ctx) => {
        if (active) setLoaded({ revision, ctx });
      })
      .catch(() => {
        void 0;
      });
    return () => {
      active = false;
    };
  }, [activeModal, revision]);
  return loaded.ctx;
}

export function useMailFolderLoader(
  activeFolder: MailFolderSelection | null,
  revision: number,
): ReadonlyArray<InboxItemView> {
  const folderKey =
    activeFolder === null
      ? ""
      : `${activeFolder.role}:${activeFolder.accountId ?? ""}:${activeFolder.folderId ?? ""}`;
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly revision: number;
    readonly items: ReadonlyArray<InboxItemView>;
  }>({ key: "", revision: -1, items: [] });

  useEffect(() => {
    if (activeFolder === null) return;
    let active = true;
    const key = `${activeFolder.role}:${activeFolder.accountId ?? ""}:${activeFolder.folderId ?? ""}`;
    void callDaemonRpc<ReadonlyArray<InboxItemView>>("mail.listFolder", {
      role: activeFolder.role,
      accountId: activeFolder.accountId,
      folderId: activeFolder.folderId,
    })
      .then((items) => {
        if (active) setLoaded({ key, revision, items });
      })
      .catch(() => {
        if (active) setLoaded({ key, revision, items: [] });
      });
    return () => {
      active = false;
    };
  }, [activeFolder, revision]);

  return activeFolder !== null && loaded.key === folderKey ? loaded.items : [];
}
