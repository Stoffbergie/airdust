import { toast } from "@ui-sdk/react/toast";
import { useRef, useState } from "react";

import { INITIAL_INBOX_ITEMS } from "./mockInboxData.ts";
import type { AttachedFileItem, InboxItem, RsvpStatus, SentReply } from "./workspaceTypes.ts";

export interface DraftEditState {
  readonly claimRemoved: boolean;
  readonly closingText: string;
  readonly recipient?: string | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
}

export const DEFAULT_DRAFT_CLOSING =
  "If this looks clean on your side, we can counter-sign tomorrow morning.\nBest, Dirk";

const ORDER_INDEX = new Map(INITIAL_INBOX_ITEMS.map((item, idx) => [item.id, idx]));

function restoreOrdered(
  current: ReadonlyArray<InboxItem>,
  item: InboxItem,
): ReadonlyArray<InboxItem> {
  if (current.some((existing) => existing.id === item.id)) {
    return current;
  }
  const targetRank = ORDER_INDEX.get(item.id) ?? -1;
  const copy = [...current];
  if (targetRank === -1) {
    copy.unshift(item);
    return copy;
  }
  const insertAt = copy.findIndex((entry) => (ORDER_INDEX.get(entry.id) ?? 999) > targetRank);
  if (insertAt === -1) {
    copy.push(item);
  } else {
    copy.splice(insertAt, 0, item);
  }
  return copy;
}

function rsvpToastMessage(title: string, status: RsvpStatus): string {
  switch (status) {
    case "pending":
      return `Reset response for ${title}`;
    case "proposed":
      return `Proposed 10:00 – 10:45 for ${title}`;
    case "accepted":
      return `Accepted ${title}`;
    case "maybe":
      return `Marked ${title} as Maybe`;
    case "declined":
      return `Declined ${title}`;
  }
}

function isMailAccountEnabled(
  item: InboxItem,
  mailEnabled: { readonly workEnabled: boolean; readonly personalEnabled: boolean },
): boolean {
  if (item.kind !== "mail") {
    return true;
  }
  if (item.account === "dirk@stoffberg.dev") {
    return mailEnabled.personalEnabled;
  }
  if (item.account === "dirk@tidewell.co") {
    return mailEnabled.workEnabled;
  }
  return true;
}

function resolveSelectedInboxItem(
  visible: ReadonlyArray<InboxItem>,
  allItems: ReadonlyArray<InboxItem>,
  selectedId: string | null,
  accountFilter: string | null,
): InboxItem | null {
  const fromVisible = visible.find((item) => item.id === selectedId);
  if (fromVisible !== undefined) {
    return fromVisible;
  }
  if (accountFilter === null) {
    const fromHistory = allItems.find((item) => item.id === selectedId);
    if (fromHistory !== undefined) {
      return fromHistory;
    }
  }
  return visible[0] ?? null;
}

function useRsvpAndDraftState() {
  const [rsvpById, setRsvpById] = useState<Record<string, RsvpStatus>>({
    "invite-arch": "pending",
    "invite-board": "pending",
  });
  const [mailReplies, setMailReplies] = useState<Record<string, ReadonlyArray<SentReply>>>({});
  const [draftEdits, setDraftEdits] = useState<Record<string, DraftEditState>>({});
  const nextReplyId = useRef(0);

  const setInviteRsvp = (id: string, status: RsvpStatus) => {
    const invite = INITIAL_INBOX_ITEMS.find((entry) => entry.id === id);
    setRsvpById((prev) => ({ ...prev, [id]: status }));
    toast(rsvpToastMessage(invite?.sender ?? "invite", status));
  };

  const addMailReply = (itemId: string, body: string, account: string, recipients?: string) => {
    nextReplyId.current += 1;
    const reply: SentReply = {
      id: `reply-${String(nextReplyId.current)}`,
      author: "You",
      time: "Just now",
      body,
      account,
      recipients,
    };
    setMailReplies((prev) => ({ ...prev, [itemId]: [...(prev[itemId] ?? []), reply] }));
    toast(recipients !== undefined ? `Sent reply to ${recipients}` : `Sent reply via ${account}`);
  };

  const updateDraftEdit = (itemId: string, patch: Partial<DraftEditState>) => {
    setDraftEdits((prev) => {
      const existing = prev[itemId] ?? { claimRemoved: false, closingText: DEFAULT_DRAFT_CLOSING };
      return { ...prev, [itemId]: { ...existing, ...patch } };
    });
  };

  return { rsvpById, setInviteRsvp, mailReplies, addMailReply, draftEdits, updateDraftEdit };
}

function buildLocalDraftItem(id: string, target: string, subject: string, body: string): InboxItem {
  const recipientName = target.split("<")[0]?.trim() || target;
  return {
    id,
    kind: "agent",
    group: "Today",
    sender: `Draft · ${recipientName}`,
    title: subject.trim() || body.slice(0, 64),
    time: "Just now",
    unread: true,
    account: "dirk@tidewell.co",
    initials: recipientName.slice(0, 2).toUpperCase(),
    tint: "d",
  };
}

function createRemoveFromQueue(
  inboxItems: ReadonlyArray<InboxItem>,
  visibleInboxItems: ReadonlyArray<InboxItem>,
  setInboxItems: React.Dispatch<React.SetStateAction<ReadonlyArray<InboxItem>>>,
  setSelectedInboxId: React.Dispatch<React.SetStateAction<string | null>>,
) {
  return (id: string, verb: string, duration?: number) => {
    const visibleIdx = visibleInboxItems.findIndex((it) => it.id === id);
    const removed = inboxItems.find((it) => it.id === id);
    if (removed === undefined) return;
    const nextVisible = visibleInboxItems.filter((it) => it.id !== id);
    setInboxItems((prev) => prev.filter((it) => it.id !== id));
    setSelectedInboxId(nextVisible[visibleIdx]?.id ?? nextVisible[visibleIdx - 1]?.id ?? null);
    toast(`${verb} "${removed.sender}"`, {
      ...(duration !== undefined ? { duration } : {}),
      action: {
        label: "Undo",
        onAction: () => {
          setInboxItems((cur) => restoreOrdered(cur, removed));
          setSelectedInboxId(removed.id);
        },
      },
    });
  };
}

function useAddAgentDraft(
  setAllKnownItems: React.Dispatch<React.SetStateAction<ReadonlyArray<InboxItem>>>,
  setInboxItems: React.Dispatch<React.SetStateAction<ReadonlyArray<InboxItem>>>,
  updateDraftEdit: (itemId: string, patch: Partial<DraftEditState>) => void,
  setSelectedInboxId: React.Dispatch<React.SetStateAction<string | null>>,
) {
  const nextDraftId = useRef(0);
  return (
    target: string,
    subject: string,
    body: string,
    attachments: ReadonlyArray<AttachedFileItem>,
  ) => {
    nextDraftId.current += 1;
    const id = `draft-local-${String(nextDraftId.current)}`;
    const draftItem = buildLocalDraftItem(id, target, subject, body);
    setAllKnownItems((prev) => [draftItem, ...prev]);
    setInboxItems((prev) => [draftItem, ...prev]);
    updateDraftEdit(id, { closingText: body, recipient: target, attachments });
    setSelectedInboxId(id);
    toast("Saved local agent draft for review");
  };
}

interface MailEnabledFlags {
  readonly workEnabled: boolean;
  readonly personalEnabled: boolean;
}

export function useInboxState(mailEnabled: MailEnabledFlags) {
  const [allKnownItems, setAllKnownItems] = useState<ReadonlyArray<InboxItem>>(INITIAL_INBOX_ITEMS);
  const [inboxItems, setInboxItems] = useState<ReadonlyArray<InboxItem>>(INITIAL_INBOX_ITEMS);
  const [accountFilter, setAccountFilter] = useState<string | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(
    INITIAL_INBOX_ITEMS[0]?.id ?? null,
  );
  const extras = useRsvpAndDraftState();

  const enabledInboxItems = inboxItems.filter((item) => isMailAccountEnabled(item, mailEnabled));
  const visibleInboxItems =
    accountFilter === null
      ? enabledInboxItems
      : enabledInboxItems.filter((item) => item.account === accountFilter);
  const allEnabledItems = allKnownItems.filter((item) => isMailAccountEnabled(item, mailEnabled));
  const selectedInboxItem = resolveSelectedInboxItem(
    visibleInboxItems,
    allEnabledItems,
    selectedInboxId,
    accountFilter,
  );
  const removeFromQueue = createRemoveFromQueue(
    inboxItems,
    visibleInboxItems,
    setInboxItems,
    setSelectedInboxId,
  );

  const addAgentDraft = useAddAgentDraft(
    setAllKnownItems,
    setInboxItems,
    extras.updateDraftEdit,
    setSelectedInboxId,
  );

  return {
    allInboxItems: allEnabledItems,
    inboxItems: enabledInboxItems,
    visibleInboxItems,
    accountFilter,
    setAccountFilter,
    selectedInboxItem,
    setSelectedInboxId,
    selectInboxItem: (id: string) => {
      setSelectedInboxId(id);
      setInboxItems((prev) => prev.map((it) => (it.id === id ? { ...it, unread: false } : it)));
    },
    settleItem: (id: string) => removeFromQueue(id, "Settled"),
    archiveItem: (id: string) => removeFromQueue(id, "Archived"),
    deleteItem: (id: string) => removeFromQueue(id, "Deleted"),
    snoozeItem: (id: string, untilLabel: string) =>
      removeFromQueue(id, `Snoozed until ${untilLabel} ·`),
    approveDraftItem: (id: string) => removeFromQueue(id, "Queued send (10s undo) ·", 10_000),
    addAgentDraft,
    toggleFlag: (id: string) =>
      setInboxItems((p) => p.map((it) => (it.id === id ? { ...it, flagged: !it.flagged } : it))),
    ...extras,
  };
}
