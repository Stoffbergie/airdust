import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from "react";

import type { AgentConnectResult } from "@airdust/contracts";

import {
  useCalendarList,
  useCalendarViewMode,
  useCalendarVisibility,
} from "../modules/calendar/views/calendarVisibility.ts";
import { useCallLobby } from "../modules/calls/lobby/callLobby.ts";
import { useOpenPlace } from "../modules/places/useOpenPlace.ts";
import { readJustDoneId, writeJustDoneId } from "../modules/reminders/useReadyReply.ts";
import {
  useNewEventDraft,
  useOpenOverMail,
} from "../modules/writing/newMessage/useOpenOverMail.ts";
import { readStoredText, storeText } from "../ui/behaviour/storedPreference.ts";
import { forgetKeptScroll } from "../ui/behaviour/useKeptScroll.ts";
import { startSidebarFold } from "../window/sidebar/sidebarFold.ts";
import { SHOW_ALL, useLibraryPlaces } from "./useLibraryPlaces.ts";
import type {
  MailFolderSelection,
  NavSection,
  SetupOrigin,
  SourceSetupId,
} from "./workspaceTypes.ts";

const SIDEBAR_KEY = "airdust.sidebar";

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
  const [openRequestId, setOpenRequestId] = useState<string | null>(null);
  const [inspectedHistoryId, setInspectedHistoryId] = useState<string | null>(null);
  const [pickedRowId, setPickedRowId] = useState<string | null>(null);
  const setAccountFilter = useCallback(
    (next: string | null, options?: { readonly clearSelection?: boolean }) => {
      countOpening();
      setInspectedHistoryId(null);
      setOpenRequestId(null);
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
      setOpenRequestId(null);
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
    openRequestId,
    setOpenRequestId,
    inspectedHistoryId,
    setInspectedHistoryId,
    pickedRowId,
    setPickedRowId,
  };
}

/** Whether the sidebar is wide, remembered between visits. */
function useSidebarWidth() {
  const [sidebarOpen, setOpen] = useState(() => readStoredText(SIDEBAR_KEY) !== "collapsed");
  const setSidebarOpen = (isOpen: boolean) => {
    if (isOpen !== sidebarOpen) startSidebarFold();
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

function useReminderSelection(
  countOpening: () => void,
  changeRemindersPlace: ReturnType<typeof useLibraryPlaces>["changeRemindersPlace"],
) {
  const [selectedReminderId, setSelectedReminderIdRaw] = useState<string | null>(null);
  const selectedReminderIdRef = useRef<string | null>(null);
  const setSelectedReminderId: Dispatch<SetStateAction<string | null>> = useCallback(
    (next) => {
      const resolved = typeof next === "function" ? next(selectedReminderIdRef.current) : next;
      if (resolved !== selectedReminderIdRef.current) countOpening();
      selectedReminderIdRef.current = resolved;
      setSelectedReminderIdRaw(resolved);
    },
    [countOpening],
  );
  const openReminder = useCallback(
    (reminderId: string) => {
      if (readJustDoneId() !== null && readJustDoneId() !== reminderId) writeJustDoneId(null);
      setSelectedReminderId(reminderId);
      changeRemindersPlace({ list: SHOW_ALL });
      forgetKeptScroll("reminders");
    },
    [changeRemindersPlace, setSelectedReminderId],
  );
  return { selectedReminderId, setSelectedReminderId, openReminder };
}

function useOverlayState(options: {
  readonly section: NavSection;
  readonly shownInboxAccountId: string | null;
  readonly countOpening: () => void;
}) {
  const { section, shownInboxAccountId, countOpening } = options;
  const [snoozeTargetId, setSnoozeTargetId] = useState<string | null>(null);
  const [searchedText, setSearchedText] = useState("");
  const newEvent = useNewEventDraft();
  const { clearNewEvent } = newEvent;
  const leaveNewEvent = useCallback(() => {
    countOpening();
    clearNewEvent();
  }, [countOpening, clearNewEvent]);
  const [setupStep, setSetupStep] = useState<SourceSetupId | null>(null);
  const [setupOrigin, setSetupOrigin] = useState<SetupOrigin>("onboarding");
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [lastConnectedToken, setLastConnectedToken] = useState<AgentConnectResult | null>(null);
  return {
    ...useOpenOverMail({
      section,
      shownInboxAccountId,
      hasNewEventDraft: newEvent.newEventDraftId !== null,
      leaveNewEvent,
      countOpening,
    }),
    ...newEvent,
    /** What the big search starts with. */
    searchedText,
    setSearchedText,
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
  const libraryPlaces = useLibraryPlaces();
  const selection = useSelectionState();
  const overlay = useOverlayState({
    section: selection.section,
    shownInboxAccountId: selection.activeMailFolder?.accountId ?? selection.accountFilter,
    countOpening: selection.countOpening,
  });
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
  const reminder = useReminderSelection(countOpening, libraryPlaces.changeRemindersPlace);
  return {
    ...selection,
    setSection,
    ...overlay,
    ...otherLibrary,
    setOpenNoteId,
    ...reminder,
    lobbyCall: useCallLobby(),
    calendarVisibility: useCalendarVisibility(),
    calendarList: useCalendarList(),
  };
}
