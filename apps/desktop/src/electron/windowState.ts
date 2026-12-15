// @effect-diagnostics globalTimers:off -- Saves are gathered on a short timer outside any Effect runtime.
import * as Electron from "electron";

import { readJsonFile, userDataFile, writeJsonFile } from "./jsonFile.ts";
import { fitBounds, overlapArea, type WindowRectangle } from "./windowBounds.ts";

const FILE_NAME = "window-state.json";
const SAVE_DELAY_MILLIS = 400;

interface SavedWindowState {
  readonly bounds: WindowRectangle;
  readonly displayId: number;
  readonly isMaximized: boolean;
}

export interface RestoredWindowState {
  readonly bounds: WindowRectangle | null;
  readonly isMaximized: boolean;
}

function isRectangle(value: unknown): value is WindowRectangle {
  if (typeof value !== "object" || value === null) return false;
  const { x, y, width, height } = value as Record<string, unknown>;
  return [x, y, width, height].every((number) => Number.isFinite(number));
}

function readSavedState(): SavedWindowState | null {
  const value = readJsonFile(userDataFile(FILE_NAME));
  if (typeof value !== "object" || value === null) return null;
  const { bounds, displayId, isMaximized } = value as Record<string, unknown>;
  if (!isRectangle(bounds) || typeof displayId !== "number" || typeof isMaximized !== "boolean") {
    return null;
  }
  return { bounds, displayId, isMaximized };
}

function targetDisplay(saved: SavedWindowState): Electron.Display {
  const displays = Electron.screen.getAllDisplays();
  const sameDisplay = displays.find((display) => display.id === saved.displayId);
  if (sameDisplay !== undefined) return sameDisplay;
  let best: Electron.Display | null = null;
  let bestArea = 0;
  for (const display of displays) {
    const area = overlapArea(saved.bounds, display.workArea);
    if (area > bestArea) {
      best = display;
      bestArea = area;
    }
  }
  return best ?? Electron.screen.getPrimaryDisplay();
}

/** Where the window was last time, fitted to the displays attached now. Must run after ready. */
export function restoreWindowState(minimumSize: {
  readonly width: number;
  readonly height: number;
}): RestoredWindowState {
  const saved = readSavedState();
  if (saved === null) return { bounds: null, isMaximized: false };
  const display = targetDisplay(saved);
  return {
    bounds: fitBounds(saved.bounds, display.workArea, minimumSize),
    isMaximized: saved.isMaximized,
  };
}

export interface TrackWindowStateOptions {
  readonly initiallyShown?: boolean;
}

/**
 * Saves the window's normal bounds, display, and maximised state as it moves and when it closes.
 * Minimised and full-screen frames are not saved; the normal frame under them is.
 */
export function trackWindowState(
  window: Electron.BrowserWindow,
  options: TrackWindowStateOptions = {},
): void {
  let hasBeenShown = options.initiallyShown ?? window.isVisible();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancelSave = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const save = () => {
    cancelSave();
    if (!hasBeenShown || window.isDestroyed() || window.isMinimized() || window.isFullScreen()) {
      return;
    }
    const bounds = window.getNormalBounds();
    const state: SavedWindowState = {
      bounds,
      displayId: Electron.screen.getDisplayMatching(bounds).id,
      isMaximized: window.isMaximized(),
    };
    writeJsonFile(userDataFile(FILE_NAME), state);
  };
  const scheduleSave = () => {
    if (!hasBeenShown) return;
    cancelSave();
    timer = setTimeout(save, SAVE_DELAY_MILLIS);
  };
  if (!hasBeenShown) {
    window.once("show", () => {
      hasBeenShown = true;
    });
  }
  window.on("resize", scheduleSave);
  window.on("move", scheduleSave);
  window.on("maximize", scheduleSave);
  window.on("unmaximize", scheduleSave);
  window.on("enter-full-screen", cancelSave);
  window.on("close", save);
}
