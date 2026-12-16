import { useCallback, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { GlobalSearchResponse, HoverPeekView } from "@airdust/contracts";

import { usePreferencesState } from "./usePreferencesState.ts";
import {
  useChatLoader,
  useDaemonSnapshot,
  useInboxItemLoader,
  useSnoozeLoader,
} from "./useWorkspaceLoaders.ts";
import { createWorkspaceActions } from "./workspaceActions.ts";
import { deriveSnapshotSlices } from "./workspaceSlices.ts";
import type { ActiveModal, NavSection, SetupOrigin, SourceSetupId } from "./workspaceTypes.ts";

function useWorkspaceUiState() {
  const [section, setSection] = useState<NavSection>("inbox");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [accountFilter, setAccountFilterRaw] = useState<string | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [inspectedHistoryId, setInspectedHistoryId] = useState<string | null>(null);
  const setAccountFilter = useCallback(
    (next: string | null | ((prev: string | null) => string | null)) => {
      setInspectedHistoryId(null);
      setAccountFilterRaw(next);
    },
    [],
  );
  const [activeChannelId, setActiveChannelId] = useState("");
  const [activeThreadParentId, setActiveThreadParentId] = useState<string | null>(null);
  const [selectedCalendarDayOverride, setSelectedCalendarDay] = useState<number | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [selectedAgentId, setSelectedAgentId] = useState<string>("");
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [snoozeTargetId, setSnoozeTargetId] = useState<string | null>(null);
  const [setupStep, setSetupStep] = useState<SourceSetupId | null>(null);
  const [setupOrigin, setSetupOrigin] = useState<SetupOrigin>("onboarding");
  const [lastConnectedToken, setLastConnectedToken] = useState<{
    readonly agentId: string;
    readonly token: string;
  } | null>(null);
  return {
    section,
    setSection,
    sidebarOpen,
    setSidebarOpen,
    accountFilter,
    setAccountFilter,
    selectedInboxId,
    setSelectedInboxId,
    inspectedHistoryId,
    setInspectedHistoryId,
    activeChannelId,
    setActiveChannelId,
    activeThreadParentId,
    setActiveThreadParentId,
    selectedCalendarDayOverride,
    setSelectedCalendarDay,
    selectedEventId,
    setSelectedEventId,
    selectedAgentId,
    setSelectedAgentId,
    activeModal,
    setActiveModal,
    snoozeTargetId,
    setSnoozeTargetId,
    setupStep,
    setSetupStep,
    setupOrigin,
    setSetupOrigin,
    lastConnectedToken,
    setLastConnectedToken,
  };
}

function useHoverPeekCache() {
  const [peekCache, setPeekCache] = useState<Record<string, HoverPeekView>>({});
  const requestHoverPeek = useCallback(
    async (inboxId: string, rev: number) => {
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
  return [...channels].sort((a, b) => b.unread - a.unread)[0]?.id ?? dms[0]?.id ?? "";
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
  readonly ui: ReturnType<typeof useWorkspaceUiState>;
  readonly slices: ReturnType<typeof deriveSnapshotSlices>;
  readonly refreshSnapshot: () => Promise<void>;
  readonly chatLoad: ReturnType<typeof useChatLoader>;
  readonly inboxLoad: ReturnType<typeof useInboxItemLoader>;
}) {
  const { ui, slices, refreshSnapshot, chatLoad, inboxLoad } = args;
  return createWorkspaceActions({
    refreshSnapshot,
    refreshActiveChat: chatLoad.refreshActiveChat,
    activeThreadParentId: ui.activeThreadParentId,
    setMailDetail: inboxLoad.setMailDetail,
    setRsvpHorizon: inboxLoad.setRsvpHorizon,
    setSelectedInboxId: ui.setSelectedInboxId,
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

/** Live workspace state hook backed exclusively by `airdustd` RPC + SSE push. */
export function useAirdustWorkspace() {
  const ui = useWorkspaceUiState();
  const { peekCache, requestHoverPeek } = useHoverPeekCache();
  const prefs = usePreferencesState(ui.setupStep !== null, ui.setActiveModal);
  const { snapshot, daemonError, revision, refreshSnapshot } = useDaemonSnapshot();
  const slices = deriveSnapshotSlices(snapshot, {
    accountFilter: ui.accountFilter,
    selectedInboxId: ui.selectedInboxId,
    inspectedHistoryId: ui.inspectedHistoryId,
  });
  const activeChannelId =
    ui.activeChannelId || pickDefaultChannelId(slices.channels, slices.directMessages);
  const chatLoad = useChatLoader({
    section: ui.section,
    activeChannelId,
    activeThreadParentId: ui.activeThreadParentId,
    revision,
  });
  const inboxLoad = useInboxItemLoader(slices.selectedInboxItem, revision);
  const snoozeContext = useSnoozeLoader(ui.activeModal, revision);
  const actions = buildActionsForWorkspace({ ui, slices, refreshSnapshot, chatLoad, inboxLoad });

  return {
    ...ui,
    ...prefs,
    ...actions,
    ...slices,
    activeChannelId,
    selectedAgentId: ui.selectedAgentId || slices.agents[0]?.id || "",
    selectedEventId: ui.selectedEventId || slices.calendarEvents[0]?.id || "",
    selectedCalendarDay: ui.selectedCalendarDayOverride ?? slices.todayDayOfMonth,
    snapshot,
    daemonError,
    mailDetail: inboxLoad.mailDetail,
    rsvpHorizon: inboxLoad.rsvpHorizon,
    chatMessages: ui.section === "chats" ? chatLoad.chatMessages : inboxLoad.inboxChatMessages,
    threadReplies: chatLoad.threadReplies,
    channelDetails: chatLoad.channelDetails,
    snoozeContext,
    peekCache,
    requestHoverPeek,
    selectInboxItem: (id: string) => {
      ui.setInspectedHistoryId(null);
      ui.setSelectedInboxId(id);
      void callDaemonRpc("inbox.markRead", { id }).then(() => refreshSnapshot());
    },
    searchGlobal: (query: string) => callDaemonRpc<GlobalSearchResponse>("search.query", { query }),
  };
}
