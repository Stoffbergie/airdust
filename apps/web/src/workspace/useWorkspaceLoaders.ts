import { useEffect, useMemo, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView, MailThreadDetail, RsvpHorizonView } from "@airdust/contracts";

import { keepUnchanged } from "../ui/behaviour/keepUnchanged.ts";

interface InboxItemDetailState {
  readonly mailDetail: MailThreadDetail | null;
  readonly failedMail: { readonly id: string; readonly attempt: number } | null;
  readonly rsvpHorizon: RsvpHorizonView | null;
}

const EMPTY_INBOX_DETAIL: InboxItemDetailState = {
  mailDetail: null,
  failedMail: null,
  rsvpHorizon: null,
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
  return {};
}

/**
 * Keeps the state itself when nothing new came, so that the window does not draw again. A mail
 * always counts as new, as that is the sign to read the text of its messages again.
 */
function takeDetail(
  prev: InboxItemDetailState,
  patch: Partial<InboxItemDetailState>,
): InboxItemDetailState {
  const next = { ...prev, ...patch };
  return patch.mailDetail === undefined ? keepUnchanged(prev, next) : next;
}

export function useInboxItemLoader(
  selectedInboxItem: InboxItemView | null,
  revision: number,
  nextVisibleMailId?: string,
) {
  const [state, setState] = useState<InboxItemDetailState>(EMPTY_INBOX_DETAIL);
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(
    () => ({ item: selectedInboxItem, attempt, revision }),
    [selectedInboxItem, attempt, revision],
  );

  useEffect(() => {
    if (nextVisibleMailId !== undefined) prefetchMailDetail(nextVisibleMailId);
  }, [nextVisibleMailId]);

  useEffect(() => {
    if (request.item === null) return;
    let active = true;
    const failedMail = { id: request.item.id, attempt: request.attempt };
    void fetchInboxDetail(request.item)
      .then((patch) => {
        if (!active) return;
        const isMissing = patch.mailDetail === null || patch.rsvpHorizon === null;
        const failure = isMissing ? failedMail : null;
        setState((prev) => takeDetail(prev, { ...patch, failedMail: failure }));
      })
      .catch(() => {
        if (active) setState((prev) => ({ ...prev, failedMail }));
      });
    return () => {
      active = false;
    };
  }, [request]);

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
  };
}
