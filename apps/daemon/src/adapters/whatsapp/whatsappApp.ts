// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { runMacTool } from "../macTool.ts";

const TOOL_TIMEOUT_MS = 20_000;
const START_TIMEOUT_MS = 20_000;
const START_INTERVAL_MS = 500;
/** WhatsApp connects and reads its database first. */
const SETTLE_MS = 3000;

/** Whether WhatsApp is running for the person this runs for. */
export async function isWhatsAppOpen(): Promise<boolean> {
  const user = process.getuid?.();
  const owner = user === undefined ? [] : ["-u", String(user)];
  const { hasWorked } = await runMacTool(
    "/usr/bin/pgrep",
    [...owner, "-x", "WhatsApp"],
    TOOL_TIMEOUT_MS,
  );
  return hasWorked;
}

/**
 * Starts WhatsApp hidden when it is closed, and says whether it is open then. Only while it is open
 * does it write what was sent in its database.
 */
export async function openWhatsAppHidden(): Promise<boolean> {
  if (await isWhatsAppOpen()) return true;
  const args = ["-g", "-j", "-b", "net.whatsapp.WhatsApp"];
  const { hasWorked } = await runMacTool("/usr/bin/open", args, TOOL_TIMEOUT_MS);
  if (!hasWorked) return false;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await NodeTimersPromises.setTimeout(START_INTERVAL_MS);
    if (!(await isWhatsAppOpen())) continue;
    await NodeTimersPromises.setTimeout(SETTLE_MS);
    return true;
  }
  return false;
}
