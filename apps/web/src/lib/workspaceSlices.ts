import type {
  InboxItemView,
  NoteSummaryView,
  ReminderSummaryView,
  WorkspaceSnapshot,
} from "@airdust/contracts";

/** Read-only note or reminder opened from global search when no inbox row exists. */
export type SelectedKnowledgeItem =
  | { readonly kind: "note"; readonly note: NoteSummaryView }
  | { readonly kind: "reminder"; readonly reminder: ReminderSummaryView }
  | null;

const EMPTY_SNAPSHOT_SLICES = {
  inboxItems: [] as WorkspaceSnapshot["inboxItems"],
  visibleInboxItems: [] as WorkspaceSnapshot["inboxItems"],
  selectedInboxItem: null as InboxItemView | null,
  selectedKnowledgeItem: null as SelectedKnowledgeItem,
  allInboxItems: [] as WorkspaceSnapshot["allInboxItems"],
  rsvpById: {} as WorkspaceSnapshot["rsvpById"],
  channels: [] as WorkspaceSnapshot["channels"],
  directMessages: [] as WorkspaceSnapshot["directMessages"],
  calendarEvents: [] as WorkspaceSnapshot["calendarEvents"],
  nowMs: Date.UTC(2026, 11, 8, 9, 45),
  todayDayOfMonth: 8,
  agents: [] as WorkspaceSnapshot["agents"],
  drafts: [] as WorkspaceSnapshot["drafts"],
  sources: [] as WorkspaceSnapshot["sources"],
  sourceConfigs: null as WorkspaceSnapshot["sourceConfigs"] | null,
  accounts: [] as WorkspaceSnapshot["accounts"],
  notes: [] as WorkspaceSnapshot["notes"],
  reminders: [] as WorkspaceSnapshot["reminders"],
  contacts: [] as WorkspaceSnapshot["contacts"],
  outbox: [] as WorkspaceSnapshot["outbox"],
};

function findKnowledgeHit(
  snapshot: WorkspaceSnapshot,
  targetId: string | null,
): SelectedKnowledgeItem {
  if (targetId === null) {
    return null;
  }
  const bare = targetId.startsWith("item-") ? targetId.slice(5) : targetId;
  const note = snapshot.notes.find((n) => n.id === bare || n.id === targetId);
  if (note !== undefined) {
    return { kind: "note", note };
  }
  const reminder = snapshot.reminders.find((r) => r.id === bare || r.id === targetId);
  if (reminder !== undefined) {
    return { kind: "reminder", reminder };
  }
  return null;
}

/** Derives filtered inbox selection and flat collection slices from a daemon `WorkspaceSnapshot`. */
export function deriveSnapshotSlices(
  snapshot: WorkspaceSnapshot | null,
  accountFilter: string | null,
  selectedInboxId: string | null,
) {
  if (snapshot === null) {
    return EMPTY_SNAPSHOT_SLICES;
  }
  const visibleInboxItems =
    accountFilter === null
      ? snapshot.inboxItems
      : snapshot.inboxItems.filter((item) => item.account === accountFilter);
  const matchedInbox =
    selectedInboxId !== null
      ? (visibleInboxItems.find((item) => item.id === selectedInboxId) ??
        snapshot.allInboxItems.find((item) => item.id === selectedInboxId))
      : undefined;
  const selectedKnowledgeItem =
    matchedInbox === undefined ? findKnowledgeHit(snapshot, selectedInboxId) : null;
  const selectedInboxItem =
    selectedKnowledgeItem !== null ? null : (matchedInbox ?? visibleInboxItems[0] ?? null);
  return {
    inboxItems: snapshot.inboxItems,
    visibleInboxItems,
    selectedInboxItem,
    selectedKnowledgeItem,
    allInboxItems: snapshot.allInboxItems,
    rsvpById: snapshot.rsvpById,
    channels: snapshot.channels,
    directMessages: snapshot.directMessages,
    calendarEvents: snapshot.calendarEvents,
    nowMs: snapshot.nowMs,
    todayDayOfMonth: snapshot.todayDayOfMonth,
    agents: snapshot.agents,
    drafts: snapshot.drafts,
    sources: snapshot.sources,
    sourceConfigs: snapshot.sourceConfigs,
    accounts: snapshot.accounts,
    notes: snapshot.notes,
    reminders: snapshot.reminders,
    contacts: snapshot.contacts,
    outbox: snapshot.outbox,
  };
}
