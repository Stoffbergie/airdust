// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

export type DesktopAppIcon = "cobalt" | "carbon" | "stone";

export interface DesktopShellPrefs {
  readonly appIcon: DesktopAppIcon;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
}

const DEFAULT_PREFS: DesktopShellPrefs = {
  appIcon: "cobalt",
  unloadOnClose: true,
  launchAtLogin: false,
};

function prefsFilePath(): string {
  return NodePath.join(Electron.app.getPath("userData"), "shell-prefs.json");
}

function isValidIcon(value: unknown): value is DesktopAppIcon {
  return value === "cobalt" || value === "carbon" || value === "stone";
}

/** Loads persisted native desktop shell preferences (Dock icon, unload-on-close, launch-at-login). */
export function loadDesktopShellPrefs(): DesktopShellPrefs {
  try {
    const raw = NodeFS.readFileSync(prefsFilePath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<DesktopShellPrefs>;
    return {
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
    return DEFAULT_PREFS;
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

/** Applies the selected macOS Dock icon variant (`cobalt`, `carbon`, or `stone`). */
export function applyDesktopDockIcon(iconsDir: string, theme: DesktopAppIcon): boolean {
  if (process.platform !== "darwin" || Electron.app.dock === undefined) {
    return false;
  }
  const iconPath = NodePath.join(iconsDir, `icon-${theme}.png`);
  if (!NodeFS.existsSync(iconPath)) {
    return false;
  }
  const image = Electron.nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    return false;
  }
  Electron.app.dock.setIcon(image);
  return true;
}
