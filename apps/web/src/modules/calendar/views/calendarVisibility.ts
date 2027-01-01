import { useState, useSyncExternalStore } from "react";

import { foldCopies } from "@airdust/shared/calendar/eventCopies";

import { readStoredText, storeText } from "../../../ui/behaviour/storedPreference.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarViewMode,
} from "../../../workspace/workspaceTypes.ts";

const HIDDEN_CALENDARS_KEY = "airdust.calendar.hidden";
const LIST_KEY = "airdust.calendar.list";
const TODO_KEY = "airdust.calendar.todo";
/** Below this width there is room for one column beside the calendar. */
const NARROW_WINDOW = "(max-width: 1240px)";
const VIEW_MODE_KEY = "airdust.calendar.view";
const VIEW_MODES: ReadonlyArray<CalendarViewMode> = ["day", "work-week", "week"];

/** Whether an account is a calendar of the person, and not one of the sample data. */
export function isRealCalendar(account: AccountSummary): boolean {
  const isSample = account.id === "calendar:work" || account.id === "calendar:personal";
  return account.source === "calendar" && account.enabled && !isSample;
}

/** Whether an event belongs to a calendar that is switched on. */
export function matchesVisibleCalendars(
  ev: CalendarEventItem,
  visibleCals: { readonly work: boolean; readonly personal: boolean; readonly teams: boolean },
  hiddenAccountIds: ReadonlySet<string>,
  useRealCalendars: boolean,
): boolean {
  if (useRealCalendars) {
    if (ev.owningAccounts.length === 0) return true;
    return ev.owningAccounts.some((accId) => !hiddenAccountIds.has(accId));
  }
  if (visibleCals[ev.calendarId]) return true;
  if (visibleCals.teams && ev.owningAccounts.some((acc) => acc.startsWith("teams:"))) return true;
  if (visibleCals.work && ev.owningAccounts.some((acc) => acc.includes("work"))) return true;
  if (visibleCals.personal && ev.owningAccounts.some((acc) => acc.includes("personal")))
    return true;
  return false;
}

type Visibility = Pick<
  ReturnType<typeof useCalendarVisibility>,
  "visibleCals" | "hiddenAccountIds"
>;

/** Leaves out the events of calendars that are switched off. */
export function filterVisibleEvents(
  events: ReadonlyArray<CalendarEventItem>,
  accounts: ReadonlyArray<AccountSummary>,
  { visibleCals, hiddenAccountIds }: Visibility,
): ReadonlyArray<CalendarEventItem> {
  const useRealCalendars = accounts.some(isRealCalendar);
  return events.filter((event) =>
    matchesVisibleCalendars(event, visibleCals, hiddenAccountIds, useRealCalendars),
  );
}

/** The events of the calendars that are switched on, each of them once. */
export function listVisibleEvents(
  events: ReadonlyArray<CalendarEventItem>,
  accounts: ReadonlyArray<AccountSummary>,
  visibility: Visibility,
): ReadonlyArray<CalendarEventItem> {
  return foldCopies(filterVisibleEvents(events, accounts, visibility));
}

function readHiddenCalendars(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(readStoredText(HIDDEN_CALENDARS_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.map(String) : []);
  } catch {
    return new Set();
  }
}

/** The day, work week or week view, remembered between visits. */
export function useCalendarViewMode() {
  const [viewMode, setViewMode] = useState<CalendarViewMode>(() => {
    const stored = readStoredText(VIEW_MODE_KEY);
    return VIEW_MODES.find((mode) => mode === stored) ?? "week";
  });
  const changeViewMode = (mode: CalendarViewMode) => {
    storeText(VIEW_MODE_KEY, mode);
    setViewMode(mode);
  };
  return { viewMode, changeViewMode };
}

/** Whether the month and the calendars stand beside the grid, remembered between visits. */
export function useCalendarList() {
  const [isOpen, setOpen] = useState(() => readStoredText(LIST_KEY) !== "hidden");
  const toggle = () => {
    storeText(LIST_KEY, isOpen ? "hidden" : "open");
    setOpen(!isOpen);
  };
  return { isOpen, toggle };
}

function subscribeNarrow(listener: () => void): () => void {
  const media = window.matchMedia(NARROW_WINDOW);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/**
 * Whether To do stands beside the grid, remembered between visits. In a narrow window it gives way
 * to the month and the calendars, and takes their place when it is asked for.
 */
export function useTodoColumn(list: ReturnType<typeof useCalendarList>) {
  const [isWanted, setWanted] = useState(() => readStoredText(TODO_KEY) !== "hidden");
  const isNarrow = useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW_WINDOW).matches,
  );
  const isOpen = isWanted && !(isNarrow && list.isOpen);
  const toggle = () => {
    storeText(TODO_KEY, isOpen ? "hidden" : "open");
    setWanted(!isOpen);
    if (!isOpen && isNarrow && list.isOpen) list.toggle();
  };
  return { isOpen, toggle };
}

/** Which calendars are switched on, remembered between visits. */
export function useCalendarVisibility() {
  const [visibleCals, setVisibleCals] = useState({ work: true, personal: true, teams: true });
  const [hiddenAccountIds, setHiddenAccountIds] = useState(readHiddenCalendars);
  const toggleCal = (key: "work" | "personal" | "teams") => {
    setVisibleCals((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const setAccountsVisible = (accountIds: ReadonlyArray<string>, visible: boolean) => {
    const next = new Set(readHiddenCalendars());
    for (const id of accountIds) {
      if (visible) next.delete(id);
      else next.add(id);
    }
    storeText(HIDDEN_CALENDARS_KEY, JSON.stringify([...next]));
    setHiddenAccountIds(next);
  };
  const toggleAccountCal = (accountId: string) =>
    setAccountsVisible([accountId], hiddenAccountIds.has(accountId));
  return { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal, setAccountsVisible };
}
