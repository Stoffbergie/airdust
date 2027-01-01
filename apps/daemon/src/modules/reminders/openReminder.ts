// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

import { isMadeUpReminderId } from "./reminddReader.ts";

const OPEN_TIMEOUT_MS = 10_000;

/** Shows a reminder in Apple Reminders. One without an id of its own opens the app only. */
export function openInReminders(reminderId: string): Promise<void> {
  const target = isMadeUpReminderId(reminderId)
    ? ["-b", "com.apple.reminders"]
    : [`x-apple-reminderkit://REMCDReminder/${encodeURIComponent(reminderId)}`];
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile("/usr/bin/open", target, { timeout: OPEN_TIMEOUT_MS }, (error) => {
      if (error === null) resolve();
      else reject(new Error("Reminders did not open"));
    });
  });
}
