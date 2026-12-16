import { useShortcut } from "@ui-sdk/react/shortcuts";
import { toast } from "@ui-sdk/react/toast";
import { useRef, useState, useSyncExternalStore } from "react";

import { MOCK_TODAY_DAY } from "./mockCalendarData.ts";
import { CHANNEL_MESSAGES, LAUNCH_THREAD_REPLIES } from "./mockChatData.ts";
import { useAgentsAndSourcesState } from "./useAgentsAndSourcesState.ts";
import { useInboxState } from "./useInboxState.ts";
import type {
  ActiveModal,
  AppIconTheme,
  AttachedFileItem,
  ChatEntry,
  NavSection,
  ResolvedThemeId,
  SetupOrigin,
  SourceSetupId,
  ThemeId,
} from "./workspaceTypes.ts";

function readStoredString<T extends string>(
  key: string,
  allowed: ReadonlyArray<T>,
  fallback: T,
): T {
  try {
    const val = window.localStorage.getItem(key);
    return allowed.includes(val as T) ? (val as T) : fallback;
  } catch {
    return fallback;
  }
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const val = window.localStorage.getItem(key);
    if (val === "true") return true;
    if (val === "false") return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function subscribeDarkMode(callback: () => void): () => void {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function useResolvedTheme(theme: ThemeId): ResolvedThemeId {
  const prefersDark = useSyncExternalStore(
    subscribeDarkMode,
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
    () => false,
  );
  if (theme === "system") {
    return prefersDark ? "cold-carbon" : "daylight";
  }
  return theme;
}

function useGlobalShortcuts(disabled: boolean, onModal: (modal: ActiveModal) => void) {
  useShortcut(
    "mod+k",
    () => {
      if (!disabled) onModal("command-palette");
    },
    { description: "Search Airdust" },
  );
  useShortcut(
    "mod+n",
    () => {
      if (!disabled) onModal("compose");
    },
    { description: "New message" },
  );
  useShortcut(
    "mod+,",
    () => {
      if (!disabled) onModal("settings");
    },
    { description: "Open Settings" },
  );
}

function usePreferencesState() {
  const [theme, setThemeState] = useState<ThemeId>(() =>
    readStoredString(
      "airdust.theme",
      ["system", "daylight", "warm-stone", "cold-carbon"],
      "daylight",
    ),
  );
  const [appIcon, setAppIconState] = useState<AppIconTheme>(() =>
    readStoredString("airdust.appIcon", ["cobalt", "carbon", "stone"], "cobalt"),
  );
  const [unloadOnClose, setUnloadState] = useState(() =>
    readStoredBool("airdust.unloadOnClose", true),
  );
  const [launchAtLogin, setLaunchState] = useState(() =>
    readStoredBool("airdust.launchAtLogin", true),
  );
  const resolvedTheme = useResolvedTheme(theme);

  return {
    theme,
    resolvedTheme,
    setTheme: (next: ThemeId) => {
      setThemeState(next);
      writeStored("airdust.theme", next);
    },
    appIcon,
    setAppIcon: (next: AppIconTheme) => {
      setAppIconState(next);
      writeStored("airdust.appIcon", next);
    },
    unloadOnClose,
    setUnloadOnClose: (next: boolean) => {
      setUnloadState(next);
      writeStored("airdust.unloadOnClose", String(next));
    },
    launchAtLogin,
    setLaunchAtLogin: (next: boolean) => {
      setLaunchState(next);
      writeStored("airdust.launchAtLogin", String(next));
    },
  };
}

function useChatState() {
  const [chatMessagesByKey, setChatMessagesByKey] =
    useState<Record<string, ReadonlyArray<ChatEntry>>>(CHANNEL_MESSAGES);
  const [threadReplies, setThreadReplies] =
    useState<ReadonlyArray<ChatEntry>>(LAUNCH_THREAD_REPLIES);
  const nextChatId = useRef(0);

  return {
    chatMessagesByKey,
    threadReplies,
    addChatMessage: (key: string, body: string, attachments?: ReadonlyArray<AttachedFileItem>) => {
      nextChatId.current += 1;
      const entry: ChatEntry = {
        id: `chat-${String(nextChatId.current)}`,
        author: "You",
        initials: "DB",
        tint: "e",
        time: "Just now",
        body,
        attachments,
      };
      setChatMessagesByKey((prev) => ({ ...prev, [key]: [...(prev[key] ?? []), entry] }));
      toast(`Posted to ${key}`);
    },
    addThreadReply: (body: string) => {
      nextChatId.current += 1;
      setThreadReplies((prev) => [
        ...prev,
        {
          id: `tr-${String(nextChatId.current)}`,
          author: "You",
          initials: "DB",
          tint: "e",
          time: "Just now",
          body,
        },
      ]);
      toast("Replied in thread");
    },
  };
}

export function useMockWorkspace() {
  const [section, setSection] = useState<NavSection>("inbox");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeChannelId, setActiveChannelId] = useState("product-launch");
  const [selectedCalendarDay, setSelectedCalendarDay] = useState(MOCK_TODAY_DAY);
  const [selectedEventId, setSelectedEventId] = useState<string>("ev-arch");
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [setupStep, setSetupStep] = useState<SourceSetupId | null>(null);
  const [setupOrigin, setSetupOrigin] = useState<SetupOrigin>("onboarding");
  const prefs = usePreferencesState();
  const chat = useChatState();
  const agentsAndSources = useAgentsAndSourcesState();
  const inbox = useInboxState(agentsAndSources.sourceConfigs.mail);

  useGlobalShortcuts(setupStep !== null, setActiveModal);

  return {
    ...prefs,
    ...chat,
    section,
    setSection,
    sidebarOpen,
    setSidebarOpen,
    activeChannelId,
    setActiveChannelId,
    selectedCalendarDay,
    setSelectedCalendarDay,
    selectedEventId,
    setSelectedEventId,
    activeModal,
    setActiveModal,
    setupStep,
    setSetupStep,
    setupOrigin,
    setSetupOrigin,
    ...inbox,
    ...agentsAndSources,
    navigateTo: (targetSection: NavSection, inboxId?: string) => {
      setSection(targetSection);
      if (targetSection === "inbox") {
        inbox.setAccountFilter(null);
      }
      if (inboxId !== undefined) {
        inbox.setSelectedInboxId(inboxId);
      }
    },
  };
}
