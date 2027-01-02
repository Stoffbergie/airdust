import type {
  AgentActivityView,
  NoteSummaryView,
  ReminderSummaryView,
  SystemPermissionsState,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import { isArchivedAway } from "../modules/inbox/inboxItems.ts";
import type { OpenedItem } from "../modules/inbox/useOpenedItemLoader.ts";
import { MAILBOX_ROLES } from "../modules/mail/folders/mailboxRoles.ts";
import type {
  AccountSummary,
  InboxItem,
  MailFolderSelection,
  MailFolderSummary,
  NavSection,
} from "./workspaceTypes.ts";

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
  visibleSettledChats: [] as WorkspaceSnapshot["inboxItems"],
  /** The settled chats of every account. */
  settledChats: [] as WorkspaceSnapshot["inboxItems"],
  archivedChats: [] as WorkspaceSnapshot["inboxItems"],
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
  libraryNotes: [] as WorkspaceSnapshot["notes"],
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

/** The notes to list under Notes. Apple notes are only there when someone chose to see them there. */
function listLibraryNotes({ notes, sourceConfigs }: WorkspaceSnapshot): WorkspaceSnapshot["notes"] {
  if (sourceConfigs?.notes.placement === "sidebar") return notes;
  return notes.filter((note) => note.isOwn);
}

/** Resolves the live heading label for a filtered account in the inbox. */
export function resolveAccountFilterLabel(
  accountFilter: string | null,
  accounts: ReadonlyArray<AccountSummary>,
): string | null {
  if (accountFilter === null) return null;
  const match = accounts.find(
    (account) => account.id === accountFilter || account.address === accountFilter,
  );
  return match === undefined ? accountFilter : match.label || match.address;
}

/** Resolves the live heading label for an open mailbox, reflecting inline account renames. */
export function resolveMailFolderLabel(
  folder: MailFolderSelection | null,
  accounts: ReadonlyArray<AccountSummary>,
  mailFolders: ReadonlyArray<MailFolderSummary>,
): string | null {
  if (folder === null) return null;
  if (folder.accountId === undefined) return folder.label;
  const account = accounts.find((candidate) => candidate.id === folder.accountId);
  if (account === undefined) return folder.label;
  const accountName = account.label || account.address;
  const splitAt = folder.label.lastIndexOf(" · ");
  const fallbackName = splitAt === -1 ? folder.label : folder.label.slice(0, splitAt);
  let baseName = fallbackName;
  if (folder.role === "mailbox") {
    baseName =
      mailFolders.find((candidate) => candidate.id === folder.folderId)?.name ?? fallbackName;
  } else {
    baseName = MAILBOX_ROLES.find((entry) => entry.role === folder.role)?.label ?? fallbackName;
  }
  return `${baseName} · ${accountName}`;
}

/**
 * Whether what a connection did can be opened: a list it saw, or an item. Every item but a chat is
 * looked up when it is opened.
 */
export function canOpenActivity(
  snapshot: Pick<WorkspaceSnapshot, "channels" | "directMessages">,
  entry: AgentActivityView,
): boolean {
  const targetId = entry.targetChannelId ?? entry.targetInboxId;
  if (targetId === undefined) return entry.targetSection !== "agents";
  if (entry.targetSection !== "chats") return true;
  return [...snapshot.channels, ...snapshot.directMessages].some(({ id }) => id === targetId);
}

/** What to show for an item opened by id that is not in the list. */
export function resolveOpenedSelection(
  snapshot: Pick<WorkspaceSnapshot, "notes" | "reminders">,
  openedId: string,
  opened: OpenedItem | null,
): {
  readonly selectedInboxItem: InboxItem | null;
  readonly selectedKnowledgeItem: SelectedKnowledgeItem;
} {
  const knowledge = findKnowledgeHit(snapshot, openedId);
  if (knowledge !== null) {
    return { selectedInboxItem: null, selectedKnowledgeItem: knowledge };
  }
  if (opened === null) {
    return { selectedInboxItem: null, selectedKnowledgeItem: { kind: "loading" } };
  }
  return opened.item === null
    ? { selectedInboxItem: null, selectedKnowledgeItem: { kind: "missing" } }
    : { selectedInboxItem: opened.item, selectedKnowledgeItem: null };
}

function filterByAccount(
  items: WorkspaceSnapshot["inboxItems"],
  accountFilter: string | null,
): WorkspaceSnapshot["inboxItems"] {
  if (accountFilter === null) return items;
  return items.filter((item) => item.accountId === accountFilter || item.account === accountFilter);
}

const NO_ITEMS: WorkspaceSnapshot["inboxItems"] = [];

interface SplitChats {
  readonly listed: WorkspaceSnapshot["inboxItems"];
  readonly archived: WorkspaceSnapshot["inboxItems"];
}

const splitChats = new WeakMap<WorkspaceSnapshot["inboxItems"], SplitChats>();

/** Parts the archived chats from the settled ones, once for every list that the daemon sends. */
function splitArchived(putAway: WorkspaceSnapshot["inboxItems"]): SplitChats {
  const known = splitChats.get(putAway);
  if (known !== undefined) return known;
  const split = {
    listed: putAway.filter((item) => !isArchivedAway(item)),
    archived: putAway.filter(isArchivedAway),
  };
  splitChats.set(putAway, split);
  return split;
}

/** Derives the filtered inbox and flat collection slices from a daemon `WorkspaceSnapshot`. */
export function deriveSnapshotSlices(
  snapshot: WorkspaceSnapshot | null,
  accountFilter: string | null,
) {
  if (snapshot === null) {
    return EMPTY_SNAPSHOT_SLICES;
  }
  const { listed, archived } = splitArchived(snapshot.settledChats ?? NO_ITEMS);
  return {
    daemonMode: snapshot.mode,
    permissions: snapshot.permissions,
    inboxItems: snapshot.inboxItems,
    visibleInboxItems: filterByAccount(snapshot.inboxItems, accountFilter),
    visibleSettledChats: filterByAccount(listed, accountFilter),
    settledChats: listed,
    archivedChats: archived,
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
    libraryNotes: listLibraryNotes(snapshot),
    reminders: snapshot.reminders,
    contacts: snapshot.contacts,
    outbox: snapshot.outbox,
  };
}

/** Reads the reminder state and permissions a note needs from the workspace. */
export function readNoteReminders(ws: {
  readonly nowMs: number;
  readonly revision: number;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly snapshot: {
    readonly allowReminderChanges?: boolean;
    readonly mode?: string;
  } | null;
  readonly setSafetyMode: (patch: { readonly allowReminderChanges: boolean }) => Promise<boolean>;
}) {
  const isSampleMode = ws.snapshot?.mode === "local-fixtures";
  return {
    list: ws.reminders,
    clock: { nowMs: ws.nowMs, useUtc: isSampleMode },
    revision: ws.revision,
    isChangeAllowed: ws.snapshot?.allowReminderChanges === true,
    isSampleMode,
    onAllowChanges: () => ws.setSafetyMode({ allowReminderChanges: true }),
  };
}

/** Whether the inbox is the list on screen. A chat that was searched for opens beside it. */
export function isInboxListShown(section: NavSection): boolean {
  return section === "inbox" || section === "chats";
}
