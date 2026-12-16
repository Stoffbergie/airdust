import type { InboxItemView, WorkspaceSnapshot } from "@airdust/contracts";

const EMPTY_SNAPSHOT_SLICES = {
  inboxItems: [] as WorkspaceSnapshot["inboxItems"],
  visibleInboxItems: [] as WorkspaceSnapshot["inboxItems"],
  selectedInboxItem: null as InboxItemView | null,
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
  const selectedInboxItem =
    visibleInboxItems.find((item) => item.id === selectedInboxId) ?? visibleInboxItems[0] ?? null;
  return {
    inboxItems: snapshot.inboxItems,
    visibleInboxItems,
    selectedInboxItem,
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
