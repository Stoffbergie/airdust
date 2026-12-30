// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { areChatRequestsPaused } from "../chatReach.ts";
import { runMacTool } from "../macTool.ts";

const TOOL_TIMEOUT_MS = 20_000;
const START_TIMEOUT_MS = 20_000;
const START_INTERVAL_MS = 500;
/** WhatsApp connects and reads its database first. */
const SETTLE_MS = 3000;
/** Just under the five minutes between two passes while nobody looks, so that none is missed. */
const LOOK_AGAIN_AFTER_MS = 4 * 60_000;

let lookAgainAtMs = 0;
let currentStart: Promise<boolean> | undefined;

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

async function startWhatsAppHidden(): Promise<boolean> {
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

/**
 * Starts WhatsApp hidden when it is closed, and says whether it is open then. Only while it is open
 * does it write what was sent in its database. Who asks while it starts waits for that same start.
 */
export async function openWhatsAppHidden(): Promise<boolean> {
  if (currentStart !== undefined) return currentStart;
  if (await isWhatsAppOpen()) return true;
  currentStart ??= startWhatsAppHidden().finally(() => {
    currentStart = undefined;
  });
  return currentStart;
}

/**
 * Starts WhatsApp hidden when it was closed, as nothing new gets in its database otherwise. Looks
 * every four minutes at most, and leaves it closed while offline.
 */
export async function keepWhatsAppOpen(): Promise<void> {
  if (Date.now() < lookAgainAtMs || areChatRequestsPaused()) return;
  lookAgainAtMs = Date.now() + LOOK_AGAIN_AFTER_MS;
  if (await openWhatsAppHidden()) return;
  process.stderr.write("[airdustd] WhatsApp was closed and could not be started\n");
}
