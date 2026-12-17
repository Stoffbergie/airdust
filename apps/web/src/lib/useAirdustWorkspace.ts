import { useCallback, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  GlobalSearchResponse,
  HoverPeekView,
  InboxItemView,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import { usePreferencesState } from "./usePreferencesState.ts";
import {
  useChatLoader,
  useDaemonSnapshot,
  useInboxItemLoader,
  useMailFolderLoader,
  useSnoozeLoader,
} from "./useWorkspaceLoaders.ts";
import { createWorkspaceActions } from "./workspaceActions.ts";
import { deriveSnapshotSlices } from "./workspaceSlices.ts";
import type {
  ActiveModal,
  MailFolderSelection,
  NavSection,
  SetupOrigin,
  SourceSetupId,
} from "./workspaceTypes.ts";

function useWorkspaceSelectionState() {
  const [section, setSection] = useState<NavSection>("inbox");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [accountFilter, setAccountFilterRaw] = useState<string | null>(null);
  const [activeMailFolder, setActiveMailFolderRaw] = useState<MailFolderSelection | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [inspectedHistoryId, setInspectedHistoryId] = useState<string | null>(null);
  const setAccountFilter = useCallback(
    (next: string | null | ((prev: string | null) => string | null)) => {
      setInspectedHistoryId(null);
      setActiveMailFolderRaw(null);
      setAccountFilterRaw(next);
    },
    [],
  );
  const setActiveMailFolder = useCallback((next: MailFolderSelection | null) => {
    setInspectedHistoryId(null);
    setAccountFilterRaw(null);
    setSelectedInboxId(null);
    setActiveMailFolderRaw(next);
  }, []);
  const [activeChannelId, setActiveChannelId] = useState("");
  const [activeThreadParentId, setActiveThreadParentId] = useState<string | null>(null);
  const [selectedCalendarDayOverride, setSelectedCalendarDay] = useState<number | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [selectedAgentId, setSelectedAgentId] = useState<string>("");
  return {
    section,
    setSection,
    sidebarOpen,
    setSidebarOpen,
    accountFilter,
    setAccountFilter,
    activeMailFolder,
    setActiveMailFolder,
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
  };
}

function useWorkspaceOverlayState() {
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [snoozeTargetId, setSnoozeTargetId] = useState<string | null>(null);
  const [setupStep, setSetupStep] = useState<SourceSetupId | null>(null);
  const [setupOrigin, setSetupOrigin] = useState<SetupOrigin>("onboarding");
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [lastConnectedToken, setLastConnectedToken] = useState<{
    readonly agentId: string;
    readonly token: string;
  } | null>(null);
  return {
    activeModal,
    setActiveModal,
    snoozeTargetId,
    setSnoozeTargetId,
    setupStep,
    setSetupStep,
    setupOrigin,
    setSetupOrigin,
    onboardingDismissed,
    setOnboardingDismissed,
    lastConnectedToken,
    setLastConnectedToken,
  };
}

function useWorkspaceUiState() {
  const selection = useWorkspaceSelectionState();
  const overlay = useWorkspaceOverlayState();
  return { ...selection, ...overlay };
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
  readonly refreshSnapshot: () => Promise<void>;
  readonly chatLoad: ReturnType<typeof useChatLoader>;
  readonly inboxLoad: ReturnType<typeof useInboxItemLoader>;
}) {
  const { allowSend, allowWriteback, ui, slices, refreshSnapshot, chatLoad, inboxLoad } = args;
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
  refreshSnapshot: () => Promise<void>,
) {
  return {
    restoreToInbox: (id: string) => {
      void callDaemonRpc("inbox.undo", { id }).then(() => refreshSnapshot());
    },
    selectInboxItem: (id: string) => {
      ui.setInspectedHistoryId(null);
      ui.setSelectedInboxId(id);
      if (!id.startsWith("folder-row-")) {
        void callDaemonRpc("inbox.markRead", { id }).then(() => refreshSnapshot());
      }
    },
    searchGlobal: (query: string) => callDaemonRpc<GlobalSearchResponse>("search.query", { query }),
  };
}

/** Live workspace state hook backed exclusively by `airdustd` RPC + SSE push. */
export function useAirdustWorkspace() {
  const ui = useWorkspaceUiState();
  const { peekCache, requestHoverPeek } = useHoverPeekCache();
  const { snapshot, daemonError, revision, refreshSnapshot } = useDaemonSnapshot();
  const slices = deriveSnapshotSlices(snapshot, {
    accountFilter: ui.accountFilter,
    selectedInboxId: ui.selectedInboxId,
    inspectedHistoryId: ui.inspectedHistoryId,
  });
  const effectiveSetupStep = resolveEffectiveSetupStep(
    snapshot,
    ui.setupStep,
    ui.onboardingDismissed,
  );
  const prefs = usePreferencesState(effectiveSetupStep !== null, ui.setActiveModal);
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
  const inboxLoad = useInboxItemLoader(feed.selectedInboxItem, revision);
  const snoozeContext = useSnoozeLoader(ui.activeModal, revision);
  const actions = buildActionsForWorkspace({
    allowSend: snapshot?.allowSend ?? false,
    allowWriteback: snapshot?.allowWriteback ?? false,
    ui,
    slices,
    refreshSnapshot,
    chatLoad,
    inboxLoad,
  });

  return {
    ...ui,
    ...prefs,
    ...actions,
    ...slices,
    ...feed,
    ...createSelectionAndSearchHelpers(ui, refreshSnapshot),
    setupStep: effectiveSetupStep,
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
  };
}
