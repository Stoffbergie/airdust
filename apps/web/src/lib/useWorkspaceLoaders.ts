import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  ChatMessageView,
  InboxItemView,
  MailThreadDetail,
  RsvpHorizonView,
  SnoozeContextView,
} from "@airdust/contracts";

import type { ActiveModal, MailFolderSelection } from "./workspaceTypes.ts";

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
      reachesBackToMs: item.arrivedAt,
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
      .catch(() => undefined);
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
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [activeFolder, revision]);

  return activeFolder !== null && loaded.key === folderKey ? loaded.items : [];
}
