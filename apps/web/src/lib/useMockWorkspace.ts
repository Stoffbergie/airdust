import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useState, useSyncExternalStore } from "react";

import { INITIAL_AGENTS, INITIAL_SOURCES } from "./mockAgentsData.ts";
import { INITIAL_INBOX_ITEMS } from "./mockInboxData.ts";
import type {
  ActiveModal,
  AgentConnection,
  ConfiguredSourceId,
  InboxItem,
  NavSection,
  ResolvedThemeId,
  RsvpStatus,
  SetupOrigin,
  SourceSetupId,
  SourceStatusSummary,
  ThemeId,
} from "./workspaceTypes.ts";

function subscribeDarkMode(callback: () => void): () => void {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function getDarkModeSnapshot(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function useResolvedTheme(theme: ThemeId): ResolvedThemeId {
  const prefersDark = useSyncExternalStore(subscribeDarkMode, getDarkModeSnapshot, () => false);
  if (theme === "system") {
    return prefersDark ? "cold-carbon" : "daylight";
  }
  return theme;
}

function updateScopeList(
  agents: ReadonlyArray<AgentConnection>,
  agentId: string,
  scopeId: string,
): ReadonlyArray<AgentConnection> {
  return agents.map((agent) =>
    agent.id !== agentId
      ? agent
      : {
          ...agent,
          scopes: agent.scopes.map((scope) =>
            scope.id === scopeId ? { ...scope, enabled: !scope.enabled } : scope,
          ),
        },
  );
}

function approveResearchInList(
  agents: ReadonlyArray<AgentConnection>,
): ReadonlyArray<AgentConnection> {
  return agents.map((agent) =>
    agent.id !== "research"
      ? agent
      : {
          ...agent,
          statusBadge: undefined,
          summary: "Codex · 2 sources",
          lastActive: "Now",
          scopes: agent.scopes.map((scope) =>
            scope.id === "sc-r-cal" ? { ...scope, enabled: true, accessLabel: "Read only" } : scope,
          ),
        },
  );
}

function updateAgentRevoked(
  agents: ReadonlyArray<AgentConnection>,
  agentId: string,
  revoked: boolean,
): ReadonlyArray<AgentConnection> {
  return agents.map((agent) => (agent.id !== agentId ? agent : { ...agent, revoked }));
}

function markSourceDone(
  sources: ReadonlyArray<SourceStatusSummary>,
  sourceId: ConfiguredSourceId,
): ReadonlyArray<SourceStatusSummary> {
  return sources.map((src) =>
    src.id !== sourceId
      ? src
      : { ...src, configured: true, summary: src.configured ? src.summary : "Configured" },
  );
}

function useGlobalShortcuts(onModal: (modal: ActiveModal) => void) {
  useShortcut("mod+k", () => onModal("command-palette"), { description: "Search Airdust" });
  useShortcut("mod+n", () => onModal("compose"), { description: "New message" });
}

function useInboxState() {
  const [inboxItems, setInboxItems] = useState<ReadonlyArray<InboxItem>>(INITIAL_INBOX_ITEMS);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(
    INITIAL_INBOX_ITEMS[0]?.id ?? null,
  );

  const selectedInboxItem =
    inboxItems.find((item) => item.id === selectedInboxId) ?? inboxItems[0] ?? null;

  const selectInboxItem = (id: string) => {
    setSelectedInboxId(id);
    setInboxItems((prev) => prev.map((it) => (it.id === id ? { ...it, unread: false } : it)));
  };

  const settleItem = (id: string) => {
    const idx = inboxItems.findIndex((it) => it.id === id);
    const next = inboxItems.filter((it) => it.id !== id);
    setInboxItems(next);
    setSelectedInboxId(next[idx]?.id ?? next[idx - 1]?.id ?? null);
  };

  const toggleFlag = (id: string) => {
    setInboxItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, flagged: !it.flagged } : it)),
    );
  };

  return {
    inboxItems,
    selectedInboxItem,
    setSelectedInboxId,
    selectInboxItem,
    settleItem,
    toggleFlag,
  };
}

export function useMockWorkspace() {
  const [theme, setTheme] = useState<ThemeId>("daylight");
  const resolvedTheme = useResolvedTheme(theme);
  const [section, setSection] = useState<NavSection>("inbox");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const inbox = useInboxState();
  const [activeChannelId, setActiveChannelId] = useState("product-launch");
  const [rsvpStatus, setRsvpStatus] = useState<RsvpStatus>("pending");
  const [agents, setAgents] = useState<ReadonlyArray<AgentConnection>>(INITIAL_AGENTS);
  const [selectedAgentId, setSelectedAgentId] = useState("inbox-assistant");
  const [sources, setSources] = useState<ReadonlyArray<SourceStatusSummary>>(INITIAL_SOURCES);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [setupStep, setSetupStep] = useState<SourceSetupId | null>(null);
  const [setupOrigin, setSetupOrigin] = useState<SetupOrigin>("onboarding");

  useGlobalShortcuts(setActiveModal);

  return {
    theme,
    resolvedTheme,
    setTheme,
    section,
    setSection,
    sidebarOpen,
    setSidebarOpen,
    ...inbox,
    activeChannelId,
    setActiveChannelId,
    rsvpStatus,
    setRsvpStatus,
    agents,
    selectedAgentId,
    setSelectedAgentId,
    toggleAgentScope: (aId: string, sId: string) => setAgents((p) => updateScopeList(p, aId, sId)),
    setAgentRevoked: (aId: string, revoked: boolean) =>
      setAgents((p) => updateAgentRevoked(p, aId, revoked)),
    approveResearchCalendar: () => setAgents(approveResearchInList),
    sources,
    markSourceConfigured: (id: ConfiguredSourceId) => setSources((p) => markSourceDone(p, id)),
    activeModal,
    setActiveModal,
    setupStep,
    setSetupStep,
    setupOrigin,
    setSetupOrigin,
    navigateTo: (targetSection: NavSection, inboxId?: string) => {
      setSection(targetSection);
      if (inboxId !== undefined) {
        inbox.setSelectedInboxId(inboxId);
      }
    },
  };
}
