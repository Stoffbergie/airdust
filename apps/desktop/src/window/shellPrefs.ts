// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

export type DesktopAppIcon = "cobalt" | "carbon" | "stone";

export type DesktopAppearance = "auto" | "light" | "dark";

export interface DesktopShellPrefs {
  readonly appearance: DesktopAppearance;
  readonly appIcon: DesktopAppIcon;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
}

export const DEFAULT_PREFS: DesktopShellPrefs = {
  appearance: "light",
  appIcon: "carbon",
  unloadOnClose: true,
  launchAtLogin: false,
};

function prefsFilePath(): string {
  return NodePath.join(Electron.app.getPath("userData"), "shell-prefs.json");
}

function isValidIcon(value: unknown): value is DesktopAppIcon {
  return value === "cobalt" || value === "carbon" || value === "stone";
}

export function isDesktopAppearance(value: unknown): value is DesktopAppearance {
  return value === "auto" || value === "light" || value === "dark";
}

/**
 * What a start without a saved appearance opens in. The first start on a Mac is light, like the app
 * itself. After an update it follows the Mac, until the app has said what was chosen before.
 */
function unsavedAppearance(): DesktopAppearance {
  const hasRunBefore = NodeFS.existsSync(
    NodePath.join(Electron.app.getPath("userData"), "Local Storage"),
  );
  return hasRunBefore ? "auto" : DEFAULT_PREFS.appearance;
}

/** Loads persisted native desktop shell preferences (Dock icon, unload-on-close, launch-at-login). */
export function loadDesktopShellPrefs(): DesktopShellPrefs {
  try {
    const raw = NodeFS.readFileSync(prefsFilePath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<DesktopShellPrefs>;
    return {
      appearance: isDesktopAppearance(parsed.appearance) ? parsed.appearance : unsavedAppearance(),
      appIcon: isValidIcon(parsed.appIcon) ? parsed.appIcon : DEFAULT_PREFS.appIcon,
      unloadOnClose:
        typeof parsed.unloadOnClose === "boolean"
          ? parsed.unloadOnClose
          : DEFAULT_PREFS.unloadOnClose,
      launchAtLogin:
        typeof parsed.launchAtLogin === "boolean"
          ? parsed.launchAtLogin
          : DEFAULT_PREFS.launchAtLogin,
    };
  } catch {
    return { ...DEFAULT_PREFS, appearance: unsavedAppearance() };
  }
}

/** Persists native desktop shell preferences to `userData/shell-prefs.json`. */
export function saveDesktopShellPrefs(prefs: DesktopShellPrefs): void {
  try {
    const target = prefsFilePath();
    NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
    NodeFS.writeFileSync(target, `${JSON.stringify(prefs, null, 2)}\n`, { mode: 0o600 });
  } catch {
    void 0;
  }
}

/** Makes the window, its menus and its dialogs light or dark like the app itself. */
export function applyDesktopAppearance(appearance: DesktopAppearance): void {
  Electron.nativeTheme.themeSource = appearance === "auto" ? "system" : appearance;
}

/** Shows how much is unread on the Dock icon, or nothing for zero. */
export function showDockUnreadCount(count: number): void {
  Electron.app.dock?.setBadge(count > 0 ? String(count) : "");
}

/** Keeps the number right while the window is closed or hidden. The notifier tells each new one. */
export function followUnreadCount(): void {
  if (process.platform !== "darwin") return;
  Electron.systemPreferences.subscribeNotification(
    "dev.stoff.airdust.unread",
    (_event, _userInfo, unread) => showDockUnreadCount(Number(unread)),
  );
}

/** Calls back when something done on a notification found that the background service has stopped. */
export function onServiceStopped(startAgain: () => void): void {
  if (process.platform !== "darwin") return;
  Electron.systemPreferences.subscribeNotification("dev.stoff.airdust.service-stopped", startAgain);
}

/** In points, twice what the Dock shows at most. A larger picture only takes up more memory. */
const DOCK_ICON_SIZE = { width: 256, height: 256 };

/** Applies the selected macOS Dock icon variant (`cobalt`, `carbon`, or `stone`). */
export function applyDesktopDockIcon(iconsDir: string, theme: DesktopAppIcon): boolean {
  if (process.platform !== "darwin" || Electron.app.dock === undefined) {
    return false;
  }
  const iconPath = NodePath.join(iconsDir, `icon-${theme}.png`);
  if (!NodeFS.existsSync(iconPath)) {
    return false;
  }
  const image = Electron.nativeImage.createFromPath(iconPath).resize(DOCK_ICON_SIZE);
  if (image.isEmpty()) {
    return false;
  }
  Electron.app.dock.setIcon(image);
  return true;
}

/**
 * Shows the chosen Dock icon when the app starts. The installed app has the carbon one of its own,
 * whose edge and shadow macOS draws like those of every other app.
 */
export function applySavedDockIcon(iconsDir: string, theme: DesktopAppIcon): void {
  const isOwnIcon = Electron.app.isPackaged && theme === DEFAULT_PREFS.appIcon;
  if (!isOwnIcon) applyDesktopDockIcon(iconsDir, theme);
}
