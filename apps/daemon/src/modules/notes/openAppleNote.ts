// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

const OPEN_TIMEOUT_MS = 20_000;

/** Shows a note in Apple Notes. Changes nothing in it. */
export function openAppleNote(noteId: string): Promise<void> {
  const address = `notes://showNote?identifier=${encodeURIComponent(noteId)}`;
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile("/usr/bin/open", [address], { timeout: OPEN_TIMEOUT_MS }, (error) => {
      if (error === null) resolve();
      else reject(new Error("Apple Notes could not be opened."));
    });
  });
}
