import { useCallback, useEffect, useRef, useState } from "react";

import type { AgentConnectResult } from "@airdust/contracts";

import { useCalendarViewMode, useCalendarVisibility } from "./calendarVisibility.ts";
import { closeCallLobby, isCallLobbyOpen, useCallLobby } from "./callLobby.ts";
import type { SavedEmail } from "./savedDrafts.ts";
import { readStoredText, storeText } from "./storedPreference.ts";
import { forgetKeptScroll } from "./useKeptScroll.ts";
import { SHOW_ALL, useLibraryPlaces } from "./useLibraryPlaces.ts";
import type {
  ActiveModal,
  FocusedChatMessage,
  MailFolderSelection,
  NavSection,
  SettingsPage,
  SetupOrigin,
  SourceSetupId,
} from "./workspaceTypes.ts";

const SIDEBAR_KEY = "airdust.sidebar";
const LAST_CHAT_KEY = "airdust.lastChat";

/**
 * The open section and chat, with the thread open in it and the message opened from a search
 * result. Leaving Chats closes both. The chat stays open, also after a restart.
 */
function useOpenPlace(countOpening: () => void) {
  const [section, setSectionRaw] = useState<NavSection>("inbox");
  const sectionRef = useRef<NavSection>("inbox");
  const [focusedChatMessage, setFocusedChatMessage] = useState<FocusedChatMessage | null>(null);
  const [activeThreadParentId, setActiveThreadParentId] = useState<string | null>(null);
  const [pickedRowId, setPickedRowId] = useState<string | null>(null);
  const setSection = useCallback(
    (next: NavSection) => {
      closeCallLobby();
      if (sectionRef.current !== next) countOpening();
      sectionRef.current = next;
      if (next !== "chats") {
        setFocusedChatMessage(null);
        setActiveThreadParentId(null);
      }
      setSectionRaw(next);
    },
    [countOpening],
  );
  const [activeChannelId, setActiveChannelIdRaw] = useState(
    () => readStoredText(LAST_CHAT_KEY) ?? "",
  );
  const [chatOpenCount, setChatOpenCount] = useState(0);
  useEffect(() => {
    storeText(LAST_CHAT_KEY, activeChannelId);
  }, [activeChannelId]);
  const setActiveChannelId = useCallback(
    (id: string) => {
      if (id !== activeChannelId) setFocusedChatMessage(null);
      setChatOpenCount((count) => count + 1);
      setActiveChannelIdRaw(id);
    },
    [activeChannelId],
  );
  const clearActiveChannel = useCallback(() => {
    setActiveChannelIdRaw("");
    setFocusedChatMessage(null);
    setActiveThreadParentId(null);
  }, []);
  return {
    section,
    setSection,
    activeChannelId,
    setActiveChannelId,
    clearActiveChannel,
    chatOpenCount,
    focusedChatMessage,
    setFocusedChatMessage,
    activeThreadParentId,
    setActiveThreadParentId,
    pickedRowId,
    setPickedRowId,
  };
}

/** Counts what the user opens or asks to open, so work that finishes later can tell they moved on. */
function useOpenings() {
  const count = useRef(0);
  const countOpening = useCallback(() => {
    count.current += 1;
  }, []);
  const watchOpenings = useCallback(() => {
    count.current += 1;
    const own = count.current;
    return () => count.current !== own;
  }, []);
  return { countOpening, watchOpenings };
}

/** Which account or mail folder the list shows, and what is open in it. */
function useShownMail(countOpening: () => void) {
  const [accountFilter, setAccountFilterRaw] = useState<string | null>(null);
  const [activeMailFolder, setActiveMailFolderRaw] = useState<MailFolderSelection | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [inspectedHistoryId, setInspectedHistoryId] = useState<string | null>(null);
  const setAccountFilter = useCallback(
    (next: string | null, options?: { readonly clearSelection?: boolean }) => {
      countOpening();
      setInspectedHistoryId(null);
      setActiveMailFolderRaw(null);
      if (options?.clearSelection === true) setSelectedInboxId(null);
      setAccountFilterRaw(next);
    },
    [countOpening],
  );
  const showEveryAccount = useCallback(() => {
    setInspectedHistoryId(null);
    setAccountFilterRaw(null);
    setActiveMailFolderRaw(null);
  }, []);
  const setActiveMailFolder = useCallback(
    (next: MailFolderSelection | null) => {
      countOpening();
      setInspectedHistoryId(null);
      setAccountFilterRaw(null);
      setSelectedInboxId(null);
      setActiveMailFolderRaw(next);
    },
    [countOpening],
  );
  return {
    accountFilter,
    setAccountFilter,
    showEveryAccount,
    activeMailFolder,
    setActiveMailFolder,
    selectedInboxId,
    setSelectedInboxId,
    inspectedHistoryId,
    setInspectedHistoryId,
  };
}

/** Whether the sidebar is wide, remembered between visits. */
function useSidebarWidth() {
  const [sidebarOpen, setOpen] = useState(() => readStoredText(SIDEBAR_KEY) !== "collapsed");
  const setSidebarOpen = (isOpen: boolean) => {
    storeText(SIDEBAR_KEY, isOpen ? "open" : "collapsed");
    setOpen(isOpen);
  };
  return { sidebarOpen, setSidebarOpen };
}

function useSelectionState() {
  const { countOpening, watchOpenings } = useOpenings();
  const place = useOpenPlace(countOpening);
  const [pickCount, setPickCount] = useState(0);
  const countPick = useCallback(() => setPickCount((count) => count + 1), []);
  const shownMail = useShownMail(countOpening);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const { viewMode, changeViewMode } = useCalendarViewMode();
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [selectedAgentId, setSelectedAgentId] = useState<string>("");
  return {
    ...place,
    ...useSidebarWidth(),
    ...shownMail,
    pickCount,
    countPick,
    countOpening,
    watchOpenings,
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

interface OpenModal {
  readonly activeModal: ActiveModal;
  /** The email compose was asked to show, instead of the one edited last. */
  readonly composedEmail?: SavedEmail | undefined;
  /** The page Settings opens on. */
  readonly settingsPage?: SettingsPage | undefined;
}

function useNewEventDraft() {
  const nextIdRef = useRef(0);
  const activeIdRef = useRef<number | null>(null);
  const [newEventDraftId, setNewEventDraftId] = useState<number | null>(null);
  const openNewEvent = useCallback(() => {
    closeCallLobby();
    nextIdRef.current += 1;
    activeIdRef.current = nextIdRef.current;
    setNewEventDraftId(nextIdRef.current);
  }, []);
  const closeNewEvent = useCallback((draftId: number): boolean => {
    if (activeIdRef.current !== draftId) return false;
    activeIdRef.current = null;
    setNewEventDraftId(null);
    return true;
  }, []);
  const clearNewEvent = useCallback(() => {
    activeIdRef.current = null;
    setNewEventDraftId(null);
  }, []);
  return { newEventDraftId, openNewEvent, closeNewEvent, clearNewEvent };
}

function useModalState() {
  const [{ activeModal, composedEmail, settingsPage = "look" }, setModal] = useState<OpenModal>({
    activeModal: null,
  });
  const setActiveModal = useCallback(
    (next: ActiveModal | ((current: ActiveModal) => ActiveModal)) =>
      setModal((open) => {
        const resolved = typeof next === "function" ? next(open.activeModal) : next;
        if (
          resolved === open.activeModal &&
          (typeof next === "function" || open.composedEmail === undefined)
        ) {
          return open;
        }
        if (resolved !== null) closeCallLobby();
        return { activeModal: resolved };
      }),
    [],
  );
  const openSettings = useCallback((page: SettingsPage) => {
    closeCallLobby();
    setModal({ activeModal: "settings", settingsPage: page });
  }, []);
  const openCompose = useCallback(
    (email: SavedEmail, options?: { readonly onlyIfNothingIsOpen: boolean }) =>
      setModal((open) => {
        if (
          options?.onlyIfNothingIsOpen === true &&
          (open.activeModal !== null || isCallLobbyOpen())
        ) {
          return open;
        }
        closeCallLobby();
        return { activeModal: "compose", composedEmail: email };
      }),
    [],
  );
  return { activeModal, setActiveModal, composedEmail, settingsPage, openSettings, openCompose };
}

function useOverlayState() {
  const modal = useModalState();
  const [snoozeTargetId, setSnoozeTargetId] = useState<string | null>(null);
  const newEvent = useNewEventDraft();
  const [setupStep, setSetupStep] = useState<SourceSetupId | null>(null);
  const [setupOrigin, setSetupOrigin] = useState<SetupOrigin>("onboarding");
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [lastConnectedToken, setLastConnectedToken] = useState<AgentConnectResult | null>(null);
  return {
    ...modal,
    ...newEvent,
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
  const [selectedReminderId, setSelectedReminderId] = useState<string | null>(null);
  const libraryPlaces = useLibraryPlaces();
  const selection = useSelectionState();
  const overlay = useOverlayState();
  const { section, setSection: setSectionRaw, countOpening } = selection;
  const { setActiveModal, clearNewEvent } = overlay;
  const setSection = useCallback(
    (next: NavSection) => {
      setSectionRaw(next);
      if (next !== section) setActiveModal(null);
      if (next !== "calendar") clearNewEvent();
    },
    [section, setSectionRaw, setActiveModal, clearNewEvent],
  );
  const { setOpenNoteId: setOpenNoteIdRaw, ...otherLibrary } = libraryPlaces;
  const setOpenNoteId = useCallback(
    (noteId: string | null) => {
      countOpening();
      setOpenNoteIdRaw(noteId);
    },
    [countOpening, setOpenNoteIdRaw],
  );
  const { changeRemindersPlace } = libraryPlaces;
  const openReminder = useCallback(
    (reminderId: string) => {
      setSelectedReminderId(reminderId);
      changeRemindersPlace({ list: SHOW_ALL });
      forgetKeptScroll("reminders");
    },
    [changeRemindersPlace],
  );
  return {
    ...selection,
    setSection,
    ...overlay,
    ...otherLibrary,
    setOpenNoteId,
    openReminder,
    lobbyCall: useCallLobby(),
    calendarVisibility: useCalendarVisibility(),
    selectedReminderId,
    setSelectedReminderId,
  };
}
