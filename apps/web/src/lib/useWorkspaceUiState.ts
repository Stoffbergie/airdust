import { useCallback, useState } from "react";

import type { AgentConnectResult } from "@airdust/contracts";

import { useCalendarViewMode, useCalendarVisibility } from "./calendarVisibility.ts";
import type {
  ActiveModal,
  MailFolderSelection,
  NavSection,
  SetupOrigin,
  SourceSetupId,
} from "./workspaceTypes.ts";

function useSelectionState() {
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
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const { viewMode, changeViewMode } = useCalendarViewMode();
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
    selectedDateKey,
    setSelectedDateKey,
    calendarViewMode: viewMode,
    setCalendarViewMode: changeViewMode,
    selectedEventId,
    setSelectedEventId,
    selectedAgentId,
    setSelectedAgentId,
  };
}

function useOverlayState() {
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [snoozeTargetId, setSnoozeTargetId] = useState<string | null>(null);
  const [setupStep, setSetupStep] = useState<SourceSetupId | null>(null);
  const [setupOrigin, setSetupOrigin] = useState<SetupOrigin>("onboarding");
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [lastConnectedToken, setLastConnectedToken] = useState<AgentConnectResult | null>(null);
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

/** Local selection, navigation, and overlay state for `useAirdustWorkspace`. */
export function useWorkspaceUiState() {
  return {
    ...useSelectionState(),
    ...useOverlayState(),
    calendarVisibility: useCalendarVisibility(),
  };
}
