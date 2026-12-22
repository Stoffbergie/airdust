import { useCallback, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  GlobalSearchResponse,
  HoverPeekView,
  InboxItemView,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import { useDaemonSnapshot } from "./useDaemonSnapshot.ts";
import { type AvailableShortcuts, usePreferencesState } from "./usePreferencesState.ts";
import {
  prefetchMailDetail,
  useChatLoader,
  useInboxItemLoader,
  useMailFolderLoader,
  useSnoozeLoader,
} from "./useWorkspaceLoaders.ts";
import { useWorkspaceUiState } from "./useWorkspaceUiState.ts";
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

function pickDefaultChannelId(
  channels: ReadonlyArray<{ readonly id: string; readonly unread: number }>,
  dms: ReadonlyArray<{ readonly id: string }>,
): string {
  const firstDmId = dms.map((dm) => dm.id).sort()[0];
  return [...channels].sort((a, b) => b.unread - a.unread)[0]?.id ?? firstDmId ?? "";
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

function openEventById(
  events: ReadonlyArray<{ readonly id: string; readonly dayOfMonth: number }>,
  ui: ReturnType<typeof useWorkspaceUiState>,
  eventId: string,
): void {
  const ev = events.find((entry) => entry.id === eventId);
  if (ev !== undefined) ui.setSelectedCalendarDay(ev.dayOfMonth);
  ui.setSelectedEventId(eventId);
  ui.setActiveModal("calendar-event");
}

function buildActionsForWorkspace(args: {
  readonly allowSend: boolean;
  readonly allowWriteback: boolean;
  readonly ui: ReturnType<typeof useWorkspaceUiState>;
  readonly slices: ReturnType<typeof deriveSnapshotSlices>;
  readonly visibleInboxItems: ReadonlyArray<InboxItemView>;
  readonly refreshSnapshot: () => Promise<void>;
  readonly chatLoad: ReturnType<typeof useChatLoader>;
  readonly inboxLoad: ReturnType<typeof useInboxItemLoader>;
}) {
  const {
    allowSend,
    allowWriteback,
    ui,
    slices,
    visibleInboxItems,
    refreshSnapshot,
    chatLoad,
    inboxLoad,
  } = args;
  return createWorkspaceActions({
    allowSend,
    allowWriteback,
    accounts: slices.accounts,
    agents: slices.agents,
    refreshSnapshot,
    refreshActiveChat: chatLoad.refreshActiveChat,
    activeThreadParentId: ui.activeThreadParentId,
    setMailDetail: inboxLoad.setMailDetail,
    setRsvpHorizon: inboxLoad.setRsvpHorizon,
    setSelectedInboxId: ui.setSelectedInboxId,
    getNextSelectionAfterRemove: (removedId) => findAdjacentInboxId(visibleInboxItems, removedId),
    setInspectedHistoryId: ui.setInspectedHistoryId,
    setAccountFilter: ui.setAccountFilter,
    setSection: ui.setSection,
    setSelectedAgentId: ui.setSelectedAgentId,
    openCalendarEvent: (eventId) => openEventById(slices.calendarEvents, ui, eventId),
    setActiveChannelId: (id) => {
      ui.setActiveChannelId(id);
      ui.setActiveThreadParentId(null);
    },
    setLastConnectedToken: ui.setLastConnectedToken,
  });
}

function createSelectionAndSearchHelpers(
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
    searchGlobal: (query: string) => callDaemonRpc<GlobalSearchResponse>("search.query", { query }),
  };
}

function resolveShortcuts(
  snapshot: WorkspaceSnapshot | null,
  setupStep: SourceSetupId | null,
): AvailableShortcuts {
  if (setupStep !== null) return "none";
  return snapshot === null ? "settings-only" : "all";
}

/** Live workspace state hook backed exclusively by `airdustd` RPC + SSE push. */
export function useAirdustWorkspace() {
  const ui = useWorkspaceUiState();
  const { peekCache, requestHoverPeek } = useHoverPeekCache();
  const { snapshot, revision, connectionLost, loadError, refreshSnapshot } = useDaemonSnapshot();
  const slices = deriveSnapshotSlices(snapshot, {
    accountFilter: ui.accountFilter,
    selectedInboxId: ui.selectedInboxId,
    inspectedHistoryId: ui.inspectedHistoryId,
  });
  const setupStep = resolveEffectiveSetupStep(snapshot, ui.setupStep, ui.onboardingDismissed);
  const prefs = usePreferencesState(resolveShortcuts(snapshot, setupStep), ui.setActiveModal);
  const activeChannelId =
    ui.activeChannelId || pickDefaultChannelId(slices.channels, slices.directMessages);
  const chatLoad = useChatLoader({
    section: ui.section,
    activeChannelId,
    activeThreadParentId: ui.activeThreadParentId,
    revision,
  });
  const folderItems = useMailFolderLoader(ui.activeMailFolder, revision);
  const feed = resolveEffectiveFeed(ui.activeMailFolder, folderItems, ui.selectedInboxId, slices);
  const nextMailId = findNextMailId(feed.visibleInboxItems, feed.selectedInboxItem);
  const inboxLoad = useInboxItemLoader(feed.selectedInboxItem, revision, nextMailId);
  const snoozeContext = useSnoozeLoader(ui.activeModal, revision);
  const actions = buildActionsForWorkspace({
    allowSend: snapshot?.allowSend ?? false,
    allowWriteback: snapshot?.allowWriteback ?? false,
    ui,
    slices,
    visibleInboxItems: feed.visibleInboxItems,
    refreshSnapshot,
    chatLoad,
    inboxLoad,
  });
  const chatMessages = ui.section === "chats" ? chatLoad.chatMessages : inboxLoad.inboxChatMessages;
  return {
    ...ui,
    ...prefs,
    ...actions,
    ...slices,
    ...feed,
    ...createSelectionAndSearchHelpers(ui, feed.visibleInboxItems),
    setupStep,
    activeChannelId,
    selectedAgentId: ui.selectedAgentId || slices.agents[0]?.id || "",
    selectedEventId: ui.selectedEventId || slices.calendarEvents[0]?.id || "",
    selectedCalendarDay: ui.selectedCalendarDayOverride ?? slices.todayDayOfMonth,
    snapshot,
    connectionLost,
    loadError,
    mailDetail: inboxLoad.mailDetail,
    rsvpHorizon: inboxLoad.rsvpHorizon,
    chatMessages,
    threadReplies: chatLoad.threadReplies,
    channelDetails: chatLoad.channelDetails,
    snoozeContext,
    peekCache,
    requestHoverPeek,
  };
}
