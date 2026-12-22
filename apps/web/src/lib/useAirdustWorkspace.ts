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
import { useOpenedItemLoader } from "./useOpenedItemLoader.ts";
import { type AvailableShortcuts, usePreferencesState } from "./usePreferencesState.ts";
import {
  prefetchMailDetail,
  useInboxItemLoader,
  useMailFolderLoader,
  useSnoozeLoader,
} from "./useWorkspaceLoaders.ts";
import { useWorkspaceUiState } from "./useWorkspaceUiState.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import { createWorkspaceActions } from "./workspaceActions.ts";
import { deriveSnapshotSlices } from "./workspaceSlices.ts";
import type { MailFolderSelection, SourceSetupId } from "./workspaceTypes.ts";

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

function resolveEffectiveFeed(
  activeMailFolder: MailFolderSelection | null,
  folderItems: ReadonlyArray<InboxItemView>,
  selectedInboxId: string | null,
  slices: ReturnType<typeof deriveSnapshotSlices>,
) {
  if (activeMailFolder === null) {
    return {
      visibleInboxItems: slices.visibleInboxItems,
      selectedInboxItem: slices.selectedInboxItem,
    };
  }
  return {
    visibleInboxItems: folderItems,
    selectedInboxItem: folderItems.find((i) => i.id === selectedInboxId) ?? folderItems[0] ?? null,
  };
}

function findAdjacentInboxId(
  items: ReadonlyArray<InboxItemView>,
  removedId: string,
): string | null {
  const idx = items.findIndex((entry) => entry.id === removedId);
  if (idx < 0) return items[0]?.id ?? null;
  return items[idx + 1]?.id ?? items[idx - 1]?.id ?? null;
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
  readonly allowWriteback: boolean;
  readonly ui: ReturnType<typeof useWorkspaceUiState>;
  readonly slices: ReturnType<typeof deriveSnapshotSlices>;
  readonly visibleInboxItems: ReadonlyArray<InboxItemView>;
  readonly refreshSnapshot: () => Promise<void>;
  readonly inboxLoad: ReturnType<typeof useInboxItemLoader>;
}) {
  const { allowSend, allowWriteback, ui, slices, visibleInboxItems, refreshSnapshot, inboxLoad } =
    args;
  return createWorkspaceActions({
    allowSend,
    allowWriteback,
    accounts: slices.accounts,
    agents: slices.agents,
    refreshSnapshot,
    setMailDetail: inboxLoad.setMailDetail,
    setRsvpHorizon: inboxLoad.setRsvpHorizon,
    setSelectedInboxId: ui.setSelectedInboxId,
    getNextSelectionAfterRemove: (removedId) => findAdjacentInboxId(visibleInboxItems, removedId),
    setInspectedHistoryId: ui.setInspectedHistoryId,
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
    selectInboxItem: (id: string) => {
      ui.setInspectedHistoryId(null);
      ui.setSelectedInboxId(id);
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
  const openedItem = useOpenedItemLoader(ui.inspectedHistoryId, revision);
  const slices = deriveSnapshotSlices(snapshot, { ...ui, openedItem });
  const setupStep = resolveEffectiveSetupStep(snapshot, ui.setupStep, ui.onboardingDismissed);
  const prefs = usePreferencesState(resolveShortcuts(snapshot, setupStep), ui.setActiveModal);
  const chatLoad = useChatLoader({
    section: ui.section,
    activeChannelId: ui.activeChannelId,
    activeThreadParentId: ui.activeThreadParentId,
    openedMessage: ui.focusedChatMessage,
    revision,
  });
  const folderItems = useMailFolderLoader(ui.activeMailFolder, revision);
  const feed = resolveEffectiveFeed(ui.activeMailFolder, folderItems, ui.selectedInboxId, slices);
  const nextMailId = findNextMailId(feed.visibleInboxItems, feed.selectedInboxItem);
  const inboxLoad = useInboxItemLoader(feed.selectedInboxItem, revision, nextMailId);
  const snoozeContext = useSnoozeLoader(ui.activeModal, revision);
  const calendar = useCalendarData(ui, slices, revision);
  const actions = buildActionsForWorkspace({
    allowSend: snapshot?.allowSend ?? false,
    allowWriteback: snapshot?.allowWriteback ?? false,
    ui,
    slices,
    visibleInboxItems: feed.visibleInboxItems,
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
