import { useCallback, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  CalendarEventView,
  GlobalSearchResponse,
  HoverPeekView,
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
import { useSnoozeContext } from "./useSnoozeContext.ts";
import { prefetchMailDetail, useInboxItemLoader } from "./useWorkspaceLoaders.ts";
import { useWorkspaceUiState } from "./useWorkspaceUiState.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import { createWorkspaceActions, type WorkspaceActionContext } from "./workspaceActions.ts";
import { deriveSnapshotSlices } from "./workspaceSlices.ts";
import type { SourceSetupId } from "./workspaceTypes.ts";

function useHoverPeekCache() {
  const [peekCache, setPeekCache] = useState<Record<string, HoverPeekView>>({});
  const requestHoverPeek = useCallback(
    async (inboxId: string, rev: number) => {
      prefetchMailDetail(inboxId);
      const key = `${inboxId}:${String(rev)}`;
      if (peekCache[key] !== undefined) return;
      try {
        const res = await callDaemonRpc<HoverPeekView | null>("inbox.hoverPeek", { id: inboxId });
        if (res !== null) setPeekCache((prev) => ({ ...prev, [key]: res }));
      } catch {
        void 0;
      }
    },
    [peekCache],
  );
  return { peekCache, requestHoverPeek };
}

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

function buildActionsForWorkspace(args: {
  readonly allowSend: boolean;
  readonly ui: ReturnType<typeof useWorkspaceUiState>;
  readonly slices: ReturnType<typeof deriveSnapshotSlices>;
  readonly isListed: WorkspaceActionContext["isListed"];
  readonly leaveList: WorkspaceActionContext["leaveList"];
  readonly refreshSnapshot: () => Promise<void>;
  readonly inboxLoad: ReturnType<typeof useInboxItemLoader>;
}) {
  const { allowSend, ui, slices, isListed, leaveList, refreshSnapshot, inboxLoad } = args;
  return createWorkspaceActions({
    allowSend,
    accounts: slices.accounts,
    agents: slices.agents,
    refreshSnapshot,
    setMailDetail: inboxLoad.setMailDetail,
    setRsvpHorizon: inboxLoad.setRsvpHorizon,
    setSelectedInboxId: ui.setSelectedInboxId,
    isListed,
    leaveList,
    setInspectedHistoryId: ui.setInspectedHistoryId,
    watchOpenings: ui.watchOpenings,
    setAccountFilter: ui.setAccountFilter,
    setSection: ui.setSection,
    setSelectedAgentId: ui.setSelectedAgentId,
    openCalendarEvent: (eventId) =>
      void openEventById(ui, eventId, slices.daemonMode === "local-fixtures"),
    setSelectedReminderId: ui.setSelectedReminderId,
    setActiveChannelId: (id) => {
      ui.setActiveChannelId(id);
      ui.setActiveThreadParentId(null);
    },
    focusChatMessage: (messageId, threadParentId) => {
      ui.setActiveThreadParentId(threadParentId);
      ui.setFocusedChatMessage({ messageId, threadParentId });
    },
    setLastConnectedToken: ui.setLastConnectedToken,
  });
}

function createSelectionHelpers(
  ui: ReturnType<typeof useWorkspaceUiState>,
  visibleInboxItems: ReadonlyArray<InboxItemView>,
) {
  return {
    selectInboxItem: (id: string, { markRead }: { readonly markRead: boolean }) => {
      ui.countOpening();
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

function searchGlobal(query: string): Promise<GlobalSearchResponse> {
  return callDaemonRpc<GlobalSearchResponse>("search.query", { query });
}

/** Live workspace state hook backed exclusively by `airdustd` RPC + SSE push. */
export function useAirdustWorkspace() {
  const ui = useWorkspaceUiState();
  const { peekCache, requestHoverPeek } = useHoverPeekCache();
  const { snapshot, revision, connectionLost, loadError, refreshSnapshot } = useDaemonSnapshot();
  const slices = deriveSnapshotSlices(snapshot, ui.accountFilter);
  const setupStep = resolveEffectiveSetupStep(snapshot, ui.setupStep, ui.onboardingDismissed);
  const prefs = usePreferencesState(resolveShortcuts(snapshot, setupStep), ui.setActiveModal);
  const chatLoad = useChatLoader({
    section: ui.section,
    activeChannelId: ui.activeChannelId,
    activeThreadParentId: ui.activeThreadParentId,
    openedMessage: ui.focusedChatMessage,
    revision,
  });
  const { isListed, leaveList, ...feed } = useInboxFeed(ui, slices, revision);
  const isInboxOnScreen = ui.section === "inbox" && setupStep === null;
  const { setUnread } = useReadState(isInboxOnScreen ? feed.selectedInboxItem : null);
  const nextMailId = findNextMailId(feed.visibleInboxItems, feed.selectedInboxItem);
  const inboxLoad = useInboxItemLoader(feed.selectedInboxItem, revision, nextMailId);
  const snoozeContext = useSnoozeContext(ui.activeModal === "snooze");
  const calendar = useCalendarData(ui, slices, revision);
  const actions = buildActionsForWorkspace({
    allowSend: snapshot?.allowSend ?? false,
    ui,
    slices,
    isListed,
    leaveList,
    refreshSnapshot,
    inboxLoad,
  });
  const chatMessages = ui.section === "chats" ? chatLoad.chatMessages : inboxLoad.inboxChatMessages;
  return {
    ...ui,
    ...prefs,
    ...actions,
    ...slices,
    ...feed,
    setUnread,
    ...createSelectionHelpers(ui, feed.visibleInboxItems),
    searchGlobal,
    setupStep,
    selectedAgentId: ui.selectedAgentId || slices.agents[0]?.id || "",
    ...calendar,
    snapshot,
    revision,
    connectionLost,
    loadError,
    mailDetail: inboxLoad.mailDetail,
    rsvpHorizon: inboxLoad.rsvpHorizon,
    ...chatLoad,
    chatMessages,
    snoozeContext,
    peekCache,
    requestHoverPeek,
  };
}
