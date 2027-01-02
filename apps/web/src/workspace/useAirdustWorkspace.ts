import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView, WorkspaceSnapshot } from "@airdust/contracts";

import { openEventById } from "../modules/calendar/event/openEventById.ts";
import { useCalendarData } from "../modules/calendar/views/useCalendarLoaders.ts";
import { type OpenConversation, useOpenChat } from "../modules/chat/conversation/useOpenChat.ts";
import { markOpenedRead, useReadState } from "../modules/chat/conversation/useReadState.ts";
import { useInboxFeed } from "../modules/inbox/list/useInboxFeed.ts";
import { useRefusedChangeNotices } from "../modules/inbox/useRefusedChangeNotices.ts";
import { useOpenedLinks } from "../modules/links/openedLinks.ts";
import { useMissingIconsAfterOffline } from "../modules/people/senderIconCache.ts";
import { type AvailableShortcuts, usePreferencesState } from "../window/usePreferencesState.ts";
import { useDaemonSnapshot } from "./useDaemonSnapshot.ts";
import { useInboxItemLoader } from "./useWorkspaceLoaders.ts";
import { useWorkspaceUiState } from "./useWorkspaceUiState.ts";
import { createWorkspaceActions, type WorkspaceActionContext } from "./workspaceActions.ts";
import { deriveSnapshotSlices } from "./workspaceSlices.ts";
import type { InboxItem, SourceSetupId } from "./workspaceTypes.ts";

function resolveEffectiveSetupStep(
  snapshot: WorkspaceSnapshot | null,
  setupStep: SourceSetupId | null,
  onboardingDismissed: boolean,
): SourceSetupId | null {
  if (setupStep !== null) return setupStep;
  if (
    snapshot !== null &&
    snapshot.mode === "live" &&
    !snapshot.permissions.onboardingCompleted &&
    !onboardingDismissed
  ) {
    return "welcome";
  }
  return null;
}

function findNextMailId(
  items: ReadonlyArray<InboxItemView>,
  selected: InboxItemView | null,
): string | undefined {
  if (selected === null) return undefined;
  const idx = items.findIndex((entry) => entry.id === selected.id);
  const next = idx >= 0 ? items[idx + 1] : undefined;
  return next?.kind === "mail" ? next.id : undefined;
}

function openMailById(ui: ReturnType<typeof useWorkspaceUiState>, inboxId: string): void {
  ui.setActiveModal(null);
  ui.closeCompose();
  ui.setActiveMailFolder(null);
  ui.setAccountFilter(null);
  ui.setSection("inbox");
  ui.setSelectedInboxId(inboxId);
  ui.setInspectedHistoryId(inboxId);
}

function openReminderDraftById(
  ui: ReturnType<typeof useWorkspaceUiState>,
  reminders: ReadonlyArray<{ readonly id: string }>,
  reminderId: string,
): boolean {
  if (!reminders.some(({ id }) => id === reminderId)) return false;
  ui.setActiveModal(null);
  ui.setSection("reminders");
  ui.openReminder(reminderId);
  return true;
}

function buildActionsForWorkspace(args: {
  readonly allowSend: boolean;
  readonly isOffline: boolean;
  readonly ui: ReturnType<typeof useWorkspaceUiState>;
  readonly slices: ReturnType<typeof deriveSnapshotSlices>;
  readonly listActions: Pick<
    WorkspaceActionContext,
    "findItem" | "leavesWhenRestored" | "leaveList"
  >;
  readonly refreshSnapshot: () => Promise<void>;
  readonly whenSnapshotCurrent: () => Promise<void>;
  readonly inboxLoad: ReturnType<typeof useInboxItemLoader>;
}) {
  const { ui, slices, refreshSnapshot, inboxLoad } = args;
  return createWorkspaceActions({
    allowSend: args.allowSend,
    isOffline: args.isOffline,
    fixedNowMs: slices.daemonMode === "local-fixtures" ? slices.nowMs : undefined,
    accounts: slices.accounts,
    agents: slices.agents,
    refreshSnapshot,
    whenSnapshotCurrent: args.whenSnapshotCurrent,
    setMailDetail: inboxLoad.setMailDetail,
    replaceRsvpHorizon: inboxLoad.replaceRsvpHorizon,
    setSelectedInboxId: ui.setSelectedInboxId,
    ...args.listActions,
    setInspectedHistoryId: ui.setInspectedHistoryId,
    countPick: () => {
      ui.countPick();
      ui.closeCompose();
    },
    watchOpenings: ui.watchOpenings,
    setAccountFilter: ui.setAccountFilter,
    setSection: ui.setSection,
    openSettings: ui.openSettings,
    setSelectedAgentId: ui.setSelectedAgentId,
    openCalendarEvent: (eventId) =>
      void openEventById(ui, eventId, slices.daemonMode === "local-fixtures"),
    openReminder: ui.openReminder,
    openNote: ui.setOpenNoteId,
    openReminderDraft: (reminderId) => openReminderDraftById(ui, slices.reminders, reminderId),
    setActiveChannelId: (id) => {
      ui.setFocusedChatMessage(null);
      ui.setActiveChannelId(id);
      ui.setActiveThreadParentId(null);
    },
    focusChatMessage: (messageId, threadParentId) => {
      ui.setActiveThreadParentId(threadParentId);
      ui.setFocusedChatMessage({ messageId, threadParentId });
    },
    setLastConnectedToken: ui.setLastConnectedToken,
    openCompose: ui.openCompose,
    openComposeUnlessBusy: ui.openComposeUnlessBusy,
    openMail: (inboxId) => openMailById(ui, inboxId),
  });
}

/** Whether the list shows one account that was switched off or removed since. */
function isShownAccountOff(
  snapshot: WorkspaceSnapshot | null,
  { accountFilter, activeMailFolder }: ReturnType<typeof useWorkspaceUiState>,
): boolean {
  const shownId = accountFilter ?? activeMailFolder?.accountId;
  if (snapshot === null || shownId === undefined) return false;
  return !snapshot.accounts.some((account) => account.id === shownId && account.enabled);
}

function storeRead(id: string): void {
  void callDaemonRpc("inbox.markRead", { id }).catch(() => undefined);
}

function createSelectionHelpers(
  ui: ReturnType<typeof useWorkspaceUiState>,
  visibleInboxItems: ReadonlyArray<InboxItem>,
  showNewestThread: () => void,
) {
  return {
    selectInboxItem: (id: string, { markRead }: { readonly markRead: boolean }) => {
      ui.setPickedRowId(null);
      ui.countOpening();
      ui.closeCompose();
      showNewestThread();
      ui.setInspectedHistoryId(null);
      ui.setSelectedInboxId(id);
      if (!markRead) return;
      const item = visibleInboxItems.find((entry) => entry.id === id);
      if (id.startsWith("folder-row-")) return;
      if (item?.draftId !== undefined) storeRead(item.draftId);
      if (item?.kind === "channel" && item.unread) ui.setPickedRowId(id);
      else if (item !== undefined) markOpenedRead(item);
      else storeRead(id);
    },
  };
}

function resolveShortcuts(
  snapshot: WorkspaceSnapshot | null,
  setupStep: SourceSetupId | null,
): AvailableShortcuts {
  if (setupStep !== null) return "none";
  return snapshot === null ? "settings-only" : "all";
}

function createShortcutTargets(
  ui: ReturnType<typeof useWorkspaceUiState>,
  startNote: () => Promise<unknown>,
) {
  return {
    setActiveModal: ui.setActiveModal,
    openCompose: () => {
      if (ui.activeModal === "calendar-event" || ui.newEventDraftId !== null) return;
      if (ui.section === "notes" && !ui.isComposing) void startNote();
      else ui.openCompose();
    },
  };
}
function resolveActiveChatId(
  snapshot: WorkspaceSnapshot | null,
  ui: ReturnType<typeof useWorkspaceUiState>,
): string {
  if (snapshot === null || ui.activeChannelId.length === 0) return "";
  const isPresent =
    snapshot.channels.some((channel) => channel.id === ui.activeChannelId) ||
    snapshot.directMessages.some((dm) => dm.id === ui.activeChannelId);
  if (isPresent) return ui.activeChannelId;
  ui.clearActiveChannel();
  return "";
}
function isChatMentionReady(
  item: InboxItemView | null,
  conversation: OpenConversation,
  openedMention: ReturnType<typeof useInboxFeed>["openedMention"],
): boolean {
  if (item?.kind !== "channel") return true;
  if (openedMention.isNewerElsewhere) return false;
  if (!openedMention.hasNewer) return true;
  if (openedMention.newestThreadId === null && conversation.isTimelineHidden) return false;
  const shown =
    openedMention.newestThreadId === null ? conversation.messages : conversation.threadMessages;
  return shown.some((message) => message.createdAt >= openedMention.newestAt);
}
/** The open item of the inbox, unless something newer in it is not on screen yet. */
function findReadyItem(
  feed: Pick<ReturnType<typeof useInboxFeed>, "selectedInboxItem" | "openedMention">,
  conversation: OpenConversation,
): InboxItemView | null {
  const { selectedInboxItem, openedMention } = feed;
  return isChatMentionReady(selectedInboxItem, conversation, openedMention)
    ? selectedInboxItem
    : null;
}
function isReadingPaused(
  ui: ReturnType<typeof useWorkspaceUiState>,
  setupStep: SourceSetupId | null,
): boolean {
  const isMakingEvent = ui.section === "inbox" && ui.newEventDraftId !== null;
  const isBehindDialog = ui.activeModal !== null || ui.lobbyCall !== null;
  return setupStep !== null || ui.isComposing || isMakingEvent || isBehindDialog;
}

/** Live workspace state hook backed exclusively by `airdustd` RPC + SSE push. */
export function useAirdustWorkspace() {
  const ui = useWorkspaceUiState();
  const { snapshot, revision, refreshSnapshot, ...connection } = useDaemonSnapshot();
  useRefusedChangeNotices(revision);
  if (isShownAccountOff(snapshot, ui)) ui.showEveryAccount();
  const slices = deriveSnapshotSlices(snapshot, ui.accountFilter);
  const setupStep = resolveEffectiveSetupStep(snapshot, ui.setupStep, ui.onboardingDismissed);
  const { listActions, showNewestThread, ...feed } = useInboxFeed(ui, slices, snapshot, revision);
  const isPaused = isReadingPaused(ui, setupStep);
  const conversation = useOpenChat(
    { ...ui, activeChannelId: resolveActiveChatId(snapshot, ui) },
    { feed, directMessages: slices.directMessages, revision, isPaused },
  );
  const isInboxOnScreen = ui.section === "inbox" && setupStep === null;
  const readState = useReadState(isInboxOnScreen ? findReadyItem(feed, conversation) : null, {
    isPaused,
    findItem: listActions.findItem,
    conversation,
    openCount: ui.section === "chats" ? ui.chatOpenCount : null,
  });
  const nextMailId = findNextMailId(feed.visibleInboxItems, feed.selectedInboxItem);
  const inboxLoad = useInboxItemLoader(feed.selectedInboxItem, revision, nextMailId);
  const calendar = useCalendarData(ui, slices, revision, snapshot !== null);
  useMissingIconsAfterOffline(snapshot?.network?.state === "offline");
  const actions = buildActionsForWorkspace({
    allowSend: snapshot?.allowSend ?? false,
    isOffline: snapshot?.network?.state === "offline",
    ui,
    slices,
    listActions,
    refreshSnapshot,
    whenSnapshotCurrent: connection.whenSnapshotCurrent,
    inboxLoad,
  });
  useOpenedLinks({ ...ui, ...slices, ...actions, ...connection, snapshot });
  const prefs = usePreferencesState(
    resolveShortcuts(snapshot, setupStep),
    createShortcutTargets(ui, () => actions.startNote()),
  );
  return {
    ...ui,
    ...prefs,
    ...actions,
    ...slices,
    ...feed,
    ...readState,
    ...createSelectionHelpers(ui, feed.visibleInboxItems, showNewestThread),
    setupStep,
    ...calendar,
    snapshot,
    revision,
    refreshSnapshot,
    ...connection,
    mailDetail: inboxLoad.mailDetail,
    retryMailDetail: inboxLoad.retryMailDetail,
    rsvpHorizon: inboxLoad.rsvpHorizon,
  };
}
