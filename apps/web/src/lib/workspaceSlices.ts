import type {
  AgentActivityView,
  InboxItemView,
  NoteSummaryView,
  ReminderSummaryView,
  SystemPermissionsState,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import type { OpenedItem } from "./useOpenedItemLoader.ts";

/** What fills the reading pane when the opened item has no inbox row of its own. */
export type SelectedKnowledgeItem =
  | { readonly kind: "note"; readonly note: NoteSummaryView }
  | { readonly kind: "reminder"; readonly reminder: ReminderSummaryView }
  | { readonly kind: "loading" }
  | { readonly kind: "missing" }
  | null;

const DEFAULT_PERMISSIONS: SystemPermissionsState = {
  fullDiskAccess: "not_applicable",
  calendar: "not_applicable",
  onboardingCompleted: true,
};

const EMPTY_SNAPSHOT_SLICES = {
  daemonMode: "local-fixtures" as WorkspaceSnapshot["mode"],
  permissions: DEFAULT_PERMISSIONS,
  inboxItems: [] as WorkspaceSnapshot["inboxItems"],
  visibleInboxItems: [] as WorkspaceSnapshot["inboxItems"],
  selectedInboxItem: null as InboxItemView | null,
  selectedKnowledgeItem: null as SelectedKnowledgeItem,
  allInboxItems: [] as WorkspaceSnapshot["allInboxItems"],
  rsvpById: {} as WorkspaceSnapshot["rsvpById"],
  channels: [] as WorkspaceSnapshot["channels"],
  directMessages: [] as WorkspaceSnapshot["directMessages"],
  nowMs: Date.UTC(2026, 11, 8, 9, 45),
  agents: [] as WorkspaceSnapshot["agents"],
  drafts: [] as WorkspaceSnapshot["drafts"],
  sources: [] as WorkspaceSnapshot["sources"],
  sourceConfigs: null as WorkspaceSnapshot["sourceConfigs"] | null,
  accounts: [] as WorkspaceSnapshot["accounts"],
  mailFolders: [] as WorkspaceSnapshot["mailFolders"],
  snoozedCount: 0,
  settledCount: 0,
  notes: [] as WorkspaceSnapshot["notes"],
  reminders: [] as WorkspaceSnapshot["reminders"],
  contacts: [] as WorkspaceSnapshot["contacts"],
  outbox: [] as WorkspaceSnapshot["outbox"],
};

function findKnowledgeHit(
  snapshot: Pick<WorkspaceSnapshot, "notes" | "reminders">,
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

/** Whether the item a connection read can be opened. Calendar events are looked up when opened. */
export function canOpenActivity(
  snapshot: Pick<
    WorkspaceSnapshot,
    "inboxItems" | "allInboxItems" | "notes" | "reminders" | "channels" | "directMessages"
  >,
  entry: AgentActivityView,
): boolean {
  const targetId = entry.targetChannelId ?? entry.targetInboxId;
  if (targetId === undefined) {
    return false;
  }
  const isTarget = ({ id }: { readonly id: string }) => id === targetId;
  if (entry.targetSection === "chats") {
    return snapshot.channels.some(isTarget) || snapshot.directMessages.some(isTarget);
  }
  if (entry.targetSection === "calendar") {
    return true;
  }
  return (
    snapshot.inboxItems.some(isTarget) ||
    snapshot.allInboxItems.some(isTarget) ||
    findKnowledgeHit(snapshot, targetId) !== null
  );
}

function resolveInboxSelection(
  snapshot: WorkspaceSnapshot,
  visibleInboxItems: WorkspaceSnapshot["inboxItems"],
  selection: {
    readonly accountFilter: string | null;
    readonly selectedInboxId: string | null;
    readonly inspectedHistoryId: string | null;
    readonly openedItem: OpenedItem | null;
  },
): {
  readonly selectedInboxItem: InboxItemView | null;
  readonly selectedKnowledgeItem: SelectedKnowledgeItem;
} {
  const matchedVisible =
    selection.selectedInboxId !== null
      ? visibleInboxItems.find((item) => item.id === selection.selectedInboxId)
      : undefined;
  if (matchedVisible !== undefined) {
    return { selectedInboxItem: matchedVisible, selectedKnowledgeItem: null };
  }
  const historyId =
    selection.accountFilter === null &&
    selection.inspectedHistoryId !== null &&
    selection.selectedInboxId === selection.inspectedHistoryId
      ? selection.inspectedHistoryId
      : null;
  if (historyId !== null) {
    const knowledge = findKnowledgeHit(snapshot, historyId);
    if (knowledge !== null) {
      return { selectedInboxItem: null, selectedKnowledgeItem: knowledge };
    }
    if (selection.openedItem === null) {
      return { selectedInboxItem: null, selectedKnowledgeItem: { kind: "loading" } };
    }
    return selection.openedItem.item === null
      ? { selectedInboxItem: null, selectedKnowledgeItem: { kind: "missing" } }
      : { selectedInboxItem: selection.openedItem.item, selectedKnowledgeItem: null };
  }
  return { selectedInboxItem: visibleInboxItems[0] ?? null, selectedKnowledgeItem: null };
}

/** Derives filtered inbox selection and flat collection slices from a daemon `WorkspaceSnapshot`. */
export function deriveSnapshotSlices(
  snapshot: WorkspaceSnapshot | null,
  selection: {
    readonly accountFilter: string | null;
    readonly selectedInboxId: string | null;
    readonly inspectedHistoryId: string | null;
    readonly openedItem: OpenedItem | null;
  },
) {
  if (snapshot === null) {
    return EMPTY_SNAPSHOT_SLICES;
  }
  const visibleInboxItems =
    selection.accountFilter === null
      ? snapshot.inboxItems
      : snapshot.inboxItems.filter(
          (item) =>
            item.accountId === selection.accountFilter || item.account === selection.accountFilter,
        );
  const { selectedInboxItem, selectedKnowledgeItem } = resolveInboxSelection(
    snapshot,
    visibleInboxItems,
    selection,
  );
  return {
    daemonMode: snapshot.mode,
    permissions: snapshot.permissions,
    inboxItems: snapshot.inboxItems,
    visibleInboxItems,
    selectedInboxItem,
    selectedKnowledgeItem,
    allInboxItems: snapshot.allInboxItems,
    rsvpById: snapshot.rsvpById,
    channels: snapshot.channels,
    directMessages: snapshot.directMessages,
    nowMs: snapshot.nowMs,
    agents: snapshot.agents,
    drafts: snapshot.drafts,
    sources: snapshot.sources,
    sourceConfigs: snapshot.sourceConfigs,
    accounts: snapshot.accounts,
    mailFolders: snapshot.mailFolders,
    snoozedCount: snapshot.snoozedCount,
    settledCount: snapshot.settledCount,
    notes: snapshot.notes,
    reminders: snapshot.reminders,
    contacts: snapshot.contacts,
    outbox: snapshot.outbox,
  };
}
