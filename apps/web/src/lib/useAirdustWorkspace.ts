import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  CalendarEventView,
  GlobalSearchResponse,
  InboxItemView,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import { toDateKey } from "./calendarDates.ts";
import { useCalendarData } from "./useCalendarLoaders.ts";
import { useChatLoader } from "./useChatLoader.ts";
import { useDaemonSnapshot } from "./useDaemonSnapshot.ts";
import { useInboxFeed } from "./useInboxFeed.ts";
import { type AvailableShortcuts, usePreferencesState } from "./usePreferencesState.ts";
import { useReadState } from "./useReadState.ts";
import { useRefusedChangeNotices } from "./useRefusedChangeNotices.ts";
import { useInboxItemLoader } from "./useWorkspaceLoaders.ts";
import { useWorkspaceUiState } from "./useWorkspaceUiState.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import { createWorkspaceActions, type WorkspaceActionContext } from "./workspaceActions.ts";
import { deriveSnapshotSlices } from "./workspaceSlices.ts";
import type { SourceSetupId } from "./workspaceTypes.ts";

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
    return "permissions";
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

async function openEventById(
  ui: ReturnType<typeof useWorkspaceUiState>,
  eventId: string,
  useUtc: boolean,
): Promise<void> {
  try {
    const event = await callDaemonRpc<CalendarEventView | null>("calendar.getEvent", { eventId });
    if (event === null) throw new Error("This event is no longer in your calendar");
    ui.setSelectedDateKey(toDateKey(event.startAt, useUtc));
    ui.setSelectedEventId(event.id);
    ui.setActiveModal("calendar-event");
  } catch (error) {
    toastRpcError(error, "Could not open this event");
  }
}

function openMailById(ui: ReturnType<typeof useWorkspaceUiState>, inboxId: string): void {
  ui.setActiveModal(null);
  ui.setActiveMailFolder(null);
  ui.setAccountFilter(null);
  ui.setSection("inbox");
  ui.setSelectedInboxId(inboxId);
  ui.setInspectedHistoryId(inboxId);
}

function buildActionsForWorkspace(args: {
  readonly allowSend: boolean;
  readonly isOffline: boolean;
  readonly ui: ReturnType<typeof useWorkspaceUiState>;
  readonly slices: ReturnType<typeof deriveSnapshotSlices>;
  readonly isListed: WorkspaceActionContext["isListed"];
  readonly leaveList: WorkspaceActionContext["leaveList"];
  readonly refreshSnapshot: () => Promise<void>;
  readonly inboxLoad: ReturnType<typeof useInboxItemLoader>;
}) {
  const { ui, slices, isListed, leaveList, refreshSnapshot, inboxLoad } = args;
  return createWorkspaceActions({
    allowSend: args.allowSend,
    isOffline: args.isOffline,
    fixedNowMs: slices.daemonMode === "local-fixtures" ? slices.nowMs : undefined,
    accounts: slices.accounts,
    agents: slices.agents,
    refreshSnapshot,
    setMailDetail: inboxLoad.setMailDetail,
    replaceRsvpHorizon: inboxLoad.replaceRsvpHorizon,
    setSelectedInboxId: ui.setSelectedInboxId,
    isListed,
    leaveList,
    setInspectedHistoryId: ui.setInspectedHistoryId,
    countPick: ui.countPick,
    watchOpenings: ui.watchOpenings,
    setAccountFilter: ui.setAccountFilter,
    setSection: ui.setSection,
    setSelectedAgentId: ui.setSelectedAgentId,
    openCalendarEvent: (eventId) =>
      void openEventById(ui, eventId, slices.daemonMode === "local-fixtures"),
    openReminder: ui.openReminder,
    openNote: ui.setOpenNoteId,
    setActiveChannelId: (id) => {
      ui.setActiveChannelId(id);
      ui.setActiveThreadParentId(null);
    },
    focusChatMessage: (messageId, threadParentId) => {
      ui.setActiveThreadParentId(threadParentId);
      ui.setFocusedChatMessage({ messageId, threadParentId });
    },
    setLastConnectedToken: ui.setLastConnectedToken,
    openCompose: ui.openCompose,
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

function createSelectionHelpers(
  ui: ReturnType<typeof useWorkspaceUiState>,
  visibleInboxItems: ReadonlyArray<InboxItemView>,
  showNewestThread: () => void,
) {
  return {
    selectInboxItem: (id: string, { markRead }: { readonly markRead: boolean }) => {
      ui.countOpening();
      showNewestThread();
      ui.setInspectedHistoryId(null);
      ui.setSelectedInboxId(id);
      if (!markRead) return;
      const alreadyRead = visibleInboxItems.find((item) => item.id === id)?.unread === false;
      if (!alreadyRead && !id.startsWith("folder-row-")) {
        void callDaemonRpc("inbox.markRead", { id }).catch(() => undefined);
      }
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

function createModalOpener(
  ui: ReturnType<typeof useWorkspaceUiState>,
  startNote: () => Promise<unknown>,
): ReturnType<typeof useWorkspaceUiState>["setActiveModal"] {
  return (modal) => {
    if (modal === "compose" && ui.section === "notes") void startNote();
    else ui.setActiveModal(modal);
  };
}

function searchGlobal(query: string): Promise<GlobalSearchResponse> {
  return callDaemonRpc<GlobalSearchResponse>("search.query", { query });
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

/** Live workspace state hook backed exclusively by `airdustd` RPC + SSE push. */
export function useAirdustWorkspace() {
  const ui = useWorkspaceUiState();
  const { snapshot, revision, refreshSnapshot, ...connection } = useDaemonSnapshot();
  useRefusedChangeNotices(revision);
  if (isShownAccountOff(snapshot, ui)) ui.showEveryAccount();
  const slices = deriveSnapshotSlices(snapshot, ui.accountFilter);
  const setupStep = resolveEffectiveSetupStep(snapshot, ui.setupStep, ui.onboardingDismissed);
  const chatLoad = useChatLoader({
    section: ui.section,
    activeChannelId: resolveActiveChatId(snapshot, ui),
    activeThreadParentId: ui.activeThreadParentId,
    openedMessage: ui.focusedChatMessage,
    revision,
  });
  const { isListed, leaveList, showNewestThread, ...feed } = useInboxFeed(ui, slices, revision);
  const isInboxOnScreen = ui.section === "inbox" && setupStep === null;
  const isItemOnScreen = isInboxOnScreen && !feed.openedMention.hasNewer;
  const { setUnread } = useReadState(isItemOnScreen ? feed.selectedInboxItem : null);
  const nextMailId = findNextMailId(feed.visibleInboxItems, feed.selectedInboxItem);
  const inboxLoad = useInboxItemLoader(feed.selectedInboxItem, revision, nextMailId);
  const calendar = useCalendarData(ui, slices, revision, snapshot !== null);
  const actions = buildActionsForWorkspace({
    allowSend: snapshot?.allowSend ?? false,
    isOffline: snapshot?.network?.state === "offline",
    ui,
    slices,
    isListed,
    leaveList,
    refreshSnapshot,
    inboxLoad,
  });
  const openModal = createModalOpener(ui, actions.startNote);
  const prefs = usePreferencesState(resolveShortcuts(snapshot, setupStep), openModal);
  const chatMessages = ui.section === "chats" ? chatLoad.chatMessages : inboxLoad.inboxChatMessages;
  return {
    ...ui,
    ...prefs,
    ...actions,
    ...slices,
    ...feed,
    setUnread,
    ...createSelectionHelpers(ui, feed.visibleInboxItems, showNewestThread),
    searchGlobal,
    setupStep,
    selectedAgentId: ui.selectedAgentId || slices.agents[0]?.id || "",
    ...calendar,
    snapshot,
    revision,
    refreshSnapshot,
    ...connection,
    mailDetail: inboxLoad.mailDetail,
    retryMailDetail: inboxLoad.retryMailDetail,
    rsvpHorizon: inboxLoad.rsvpHorizon,
    ...chatLoad,
    chatMessages,
  };
}
