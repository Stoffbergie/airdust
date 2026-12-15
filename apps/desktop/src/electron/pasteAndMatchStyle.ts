import type * as Electron from "electron";

function isPlainPasteShortcut(input: Electron.Input): boolean {
  if (input.type !== "keyDown" || input.alt) return false;
  if (!input.shift || input.key.toLowerCase() !== "v") return false;
  return process.platform === "darwin"
    ? input.meta && !input.control
    : input.control && !input.meta;
}

/**
 * Binds Command-Shift-V (macOS) / Ctrl-Shift-V (Linux/Windows) to paste as plain text, matching
 * surrounding style.
 */
export function attachPasteAndMatchStyle(window: Electron.BrowserWindow): void {
  window.webContents.on("before-input-event", (event, input) => {
    if (!isPlainPasteShortcut(input)) return;
    event.preventDefault();
    window.webContents.pasteAndMatchStyle();
  });
}
