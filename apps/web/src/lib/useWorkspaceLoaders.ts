import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  ChatMessageView,
  InboxItemView,
  MailThreadDetail,
  RsvpHorizonView,
} from "@airdust/contracts";

interface InboxItemDetailState {
  readonly revision: number;
  readonly mailDetail: MailThreadDetail | null;
  readonly failedMail: { readonly id: string; readonly attempt: number } | null;
  readonly rsvpHorizon: RsvpHorizonView | null;
  readonly chatInboxId: string;
  readonly chatThreadParentId?: string | undefined;
  readonly chatMessages: ReadonlyArray<ChatMessageView>;
}

const EMPTY_INBOX_DETAIL: InboxItemDetailState = {
  revision: -1,
  mailDetail: null,
  failedMail: null,
  rsvpHorizon: null,
  chatInboxId: "",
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
    if (mailDetail === null) mailDetailCache.delete(item.id);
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
    const { channelId, threadParentId: parentId } = item;
    const chatMessages = await callDaemonRpc<ReadonlyArray<ChatMessageView>>(
      parentId === undefined ? "chat.getStream" : "chat.getThread",
      { channelId, parentId, includeParent: true, reachesBackToMs: item.arrivedAt },
    );
    return { chatInboxId: item.id, chatThreadParentId: parentId, chatMessages };
  }
  return {};
}

export function useInboxItemLoader(
  selectedInboxItem: InboxItemView | null,
  revision: number,
  nextVisibleMailId?: string,
) {
  const [state, setState] = useState<InboxItemDetailState>(EMPTY_INBOX_DETAIL);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (nextVisibleMailId !== undefined) prefetchMailDetail(nextVisibleMailId);
  }, [nextVisibleMailId]);

  useEffect(() => {
    if (selectedInboxItem === null) return;
    let active = true;
    const failedMail = { id: selectedInboxItem.id, attempt };
    void fetchInboxDetail(selectedInboxItem)
      .then((patch) => {
        if (!active) return;
        const isMissing = patch.mailDetail === null || patch.rsvpHorizon === null;
        const failure = isMissing ? failedMail : null;
        setState((prev) => ({ ...prev, ...patch, failedMail: failure, revision }));
      })
      .catch(() => {
        if (active) setState((prev) => ({ ...prev, failedMail }));
      });
    return () => {
      active = false;
    };
  }, [selectedInboxItem, revision, attempt]);

  const hasFailed =
    state.failedMail?.id === selectedInboxItem?.id && state.failedMail?.attempt === attempt;
  let activeMailDetail: MailThreadDetail | null = null;
  if (selectedInboxItem?.kind === "mail") {
    activeMailDetail =
      state.mailDetail?.inboxId === selectedInboxItem.id
        ? state.mailDetail
        : (mailDetailCache.get(selectedInboxItem.id) ?? null);
  }

  return {
    mailDetail: activeMailDetail,
    retryMailDetail:
      activeMailDetail === null && hasFailed ? () => setAttempt((prev) => prev + 1) : undefined,
    setMailDetail: (mailDetail: MailThreadDetail | null) => {
      cacheMailDetail(mailDetail);
      setState((prev) => ({ ...prev, mailDetail }));
    },
    rsvpHorizon:
      selectedInboxItem?.kind === "calendar" && state.rsvpHorizon?.inviteId === selectedInboxItem.id
        ? state.rsvpHorizon
        : null,
    /** Takes a newer version of a meeting, unless another one was opened since. */
    replaceRsvpHorizon: (inviteId: string, rsvpHorizon: RsvpHorizonView | null) =>
      setState((prev) =>
        prev.rsvpHorizon?.inviteId === inviteId ? { ...prev, rsvpHorizon } : prev,
      ),
    inboxChatMessages:
      selectedInboxItem?.id === state.chatInboxId &&
      selectedInboxItem.threadParentId === state.chatThreadParentId
        ? state.chatMessages
        : [],
  };
}
