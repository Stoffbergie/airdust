import { useShortcut } from "@ui-sdk/react/shortcuts";
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";

import {
  getDesktopShellPrefs,
  isDesktopHost,
  setDesktopAppIcon,
  setDesktopLaunchAtLogin,
  setDesktopUnloadOnClose,
} from "./desktopHost.ts";
import type { ActiveModal, AppIconTheme, ResolvedThemeId, ThemeId } from "./workspaceTypes.ts";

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
    if (val === "true") {
      return true;
    }
    if (val === "false") {
      return false;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    void 0;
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

/** Turns transitions off while a theme takes over, or parts with one trail behind all the others. */
function useSwitchedAtOnce(theme: ResolvedThemeId): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset["themeSwitching"] = theme;
    root.getBoundingClientRect();
    delete root.dataset["themeSwitching"];
  }, [theme]);
}

/** Global shortcuts that may open something now; only Settings works without a workspace. */
export type AvailableShortcuts = "all" | "settings-only" | "none";

function useGlobalShortcuts(
  available: AvailableShortcuts,
  onOpenModal: (modal: ActiveModal) => void,
): void {
  useShortcut(
    "mod+k",
    () => {
      if (available === "all") onOpenModal("command-palette");
    },
    { description: "Search Airdust" },
  );
  useShortcut(
    "mod+n",
    () => {
      if (available === "all") onOpenModal("compose");
    },
    { description: "New message" },
  );
  useShortcut(
    "mod+,",
    () => {
      if (available !== "none") onOpenModal("settings");
    },
    { description: "Open Settings" },
  );
}

function useHydrateDesktopPrefs(args: {
  readonly setAppIconState: (next: AppIconTheme) => void;
  readonly setUnloadState: (next: boolean) => void;
  readonly setLaunchState: (next: boolean) => void;
}): void {
  const { setAppIconState, setUnloadState, setLaunchState } = args;
  useEffect(() => {
    if (!isDesktopHost()) return;
    let cancelled = false;
    void getDesktopShellPrefs().then((nativePrefs) => {
      if (cancelled || nativePrefs === null) return;
      setAppIconState(nativePrefs.appIcon);
      setUnloadState(nativePrefs.unloadOnClose);
      setLaunchState(nativePrefs.launchAtLogin);
      writeStored("airdust.appIcon", nativePrefs.appIcon);
      writeStored("airdust.unloadOnClose", String(nativePrefs.unloadOnClose));
      writeStored("airdust.launchAtLogin", String(nativePrefs.launchAtLogin));
    });
    return () => {
      cancelled = true;
    };
  }, [setAppIconState, setUnloadState, setLaunchState]);
}

async function saveLaunchAtLogin(next: boolean): Promise<boolean> {
  const saved = !isDesktopHost() || (await setDesktopLaunchAtLogin(next).catch(() => false));
  if (saved) writeStored("airdust.launchAtLogin", String(next));
  return saved;
}

/** Manages local shell appearance preferences and global keyboard shortcuts. */
export function usePreferencesState(
  availableShortcuts: AvailableShortcuts,
  onOpenModal: (modal: ActiveModal) => void,
) {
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
    readStoredBool("airdust.launchAtLogin", false),
  );
  const resolvedTheme = useResolvedTheme(theme);
  useSwitchedAtOnce(resolvedTheme);
  useGlobalShortcuts(availableShortcuts, onOpenModal);
  useHydrateDesktopPrefs({ setAppIconState, setUnloadState, setLaunchState });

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
      void setDesktopAppIcon(next);
    },
    unloadOnClose,
    setUnloadOnClose: (next: boolean) => {
      setUnloadState(next);
      writeStored("airdust.unloadOnClose", String(next));
      void setDesktopUnloadOnClose(next);
    },
    launchAtLogin,
    setLaunchAtLogin: (next: boolean) => {
      setLaunchState(next);
      void saveLaunchAtLogin(next).then((saved) => {
        if (saved) return;
        setLaunchState(!next);
        toast("macOS did not change Launch at login", {
          description: "Check Login Items in System Settings",
        });
      });
    },
  };
}
