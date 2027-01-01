// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import { stagedAppPath } from "./stagedUpdate.ts";

/**
 * Waits for the app to end, puts the new one in its place and opens it. When the new app cannot be
 * put there, the old one comes back.
 */
const SWAP_SCRIPT = `
pid=$1 current=$2 staged=$3 replaced=$4
tries=0
while kill -0 "$pid" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 150 ] || exit 1
  sleep 0.2
done
rm -rf "$replaced"
mv "$current" "$replaced" || { open "$current"; exit 1; }
if mv "$staged" "$current"; then rm -rf "$replaced"; else rm -rf "$current"; mv "$replaced" "$current"; fi
open "$current"
`;

function installedAppPath(): string {
  return NodePath.resolve(Electron.app.getPath("exe"), "../../..");
}

/** Whether this copy can be replaced. One that runs from a disk image or belongs to root cannot. */
export function canReplaceApp(): boolean {
  if (process.platform !== "darwin" || !Electron.app.isPackaged) return false;
  const app = installedAppPath();
  if (app.startsWith("/Volumes/") || app.includes("/AppTranslocation/")) return false;
  try {
    NodeFS.accessSync(app, NodeFS.constants.W_OK);
    NodeFS.accessSync(NodePath.dirname(app), NodeFS.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

let swapAtQuit: (() => void) | undefined;

/** Ends the app and opens it again as the version that waits, which has been checked before. */
export function restartInto(version: string): void {
  forgetRestart();
  const staged = stagedAppPath(version);
  const replaced = NodePath.join(NodePath.dirname(staged), "Replaced.app");
  const args = [String(process.pid), installedAppPath(), staged, replaced];
  swapAtQuit = () => {
    NodeChildProcess.spawn("/bin/sh", ["-c", SWAP_SCRIPT, "airdust-update", ...args], {
      detached: true,
      stdio: "ignore",
    }).unref();
  };
  Electron.app.once("will-quit", swapAtQuit);
  Electron.app.quit();
}

/** Someone chose to stay in a call, so a later quit is only a quit. */
export function forgetRestart(): void {
  if (swapAtQuit !== undefined) Electron.app.off("will-quit", swapAtQuit);
  swapAtQuit = undefined;
}
