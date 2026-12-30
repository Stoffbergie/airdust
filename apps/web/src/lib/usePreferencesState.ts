import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";

import {
  getDesktopShellPrefs,
  isDesktopHost,
  setDesktopAppearance,
  setDesktopAppIcon,
  setDesktopLaunchAtLogin,
  setDesktopUnloadOnClose,
} from "./desktopHost.ts";
import {
  isMacDark,
  type Look,
  paintLook,
  readLook,
  resolveAppearance,
  saveLook,
  subscribeMacAppearance,
} from "./look.ts";
import { showFailureNotice } from "./notices.ts";
import type { ActiveModal, AppIconTheme } from "./workspaceTypes.ts";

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

function useLook() {
  const [look, setLook] = useState(readLook);
  const macIsDark = useSyncExternalStore(subscribeMacAppearance, isMacDark, () => false);
  const resolvedAppearance = resolveAppearance(look.appearance, macIsDark);
  useLayoutEffect(
    () => paintLook(look.theme, resolvedAppearance),
    [look.theme, resolvedAppearance],
  );
  useEffect(() => {
    void setDesktopAppearance(look.appearance);
  }, [look.appearance]);
  return {
    look,
    setLook: (patch: Partial<Look>) => {
      const next = { ...look, ...patch };
      setLook(next);
      saveLook(next);
    },
  };
}

/** Global shortcuts that may open something now; only Settings works without a workspace. */
export type AvailableShortcuts = "all" | "settings-only" | "none";

interface ShortcutTargets {
  readonly setActiveModal: (modal: ActiveModal) => void;
  readonly openCompose: () => void;
}

function useGlobalShortcuts(
  available: AvailableShortcuts,
  { setActiveModal, openCompose }: ShortcutTargets,
): void {
  useShortcut(
    "mod+k",
    () => {
      if (available === "all") setActiveModal("command-palette");
    },
    { description: "Search Airdust" },
  );
  useShortcut(
    "mod+n",
    () => {
      if (available === "all") openCompose();
    },
    { description: "New message" },
  );
  useShortcut(
    "mod+,",
    () => {
      if (available !== "none") setActiveModal("settings");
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

function applyFavicon(theme: AppIconTheme): void {
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')) {
    const ext = link.type === "image/png" ? "png" : "svg";
    const next = link.cloneNode(false) as HTMLLinkElement;
    next.href = `/icons/airdust-${theme}.${ext}`;
    link.replaceWith(next);
  }
}

/** Manages local shell appearance preferences and global keyboard shortcuts. */
export function usePreferencesState(
  availableShortcuts: AvailableShortcuts,
  shortcutTargets: ShortcutTargets,
) {
  const { look, setLook } = useLook();
  const [appIcon, setAppIconState] = useState<AppIconTheme>(() =>
    readStoredString("airdust.appIcon", ["cobalt", "carbon", "stone"], "carbon"),
  );
  const [unloadOnClose, setUnloadState] = useState(() =>
    readStoredBool("airdust.unloadOnClose", true),
  );
  const [launchAtLogin, setLaunchState] = useState(() =>
    readStoredBool("airdust.launchAtLogin", false),
  );
  useGlobalShortcuts(availableShortcuts, shortcutTargets);
  useHydrateDesktopPrefs({ setAppIconState, setUnloadState, setLaunchState });
  useEffect(() => {
    applyFavicon(appIcon);
  }, [appIcon]);

  return {
    look,
    setLook,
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
        showFailureNotice({
          text: "macOS did not change this. Add or remove Airdust in System Settings, under Open at Login",
          settings: "login-items",
        });
      });
    },
  };
}
