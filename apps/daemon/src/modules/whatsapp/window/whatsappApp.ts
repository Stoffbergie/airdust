// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeTimersPromises from "node:timers/promises";

import type { MacAppState } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { watchApp } from "../../../mac/appWatch.ts";
import { readAppProcess, readProgram, setBackgroundPace, waitUntil } from "../../../mac/macApp.ts";
import { askQuietLauncher, startInBackground } from "../../../mac/quietLauncher.ts";
import { areChatRequestsPaused } from "../../chat/sync/chatReach.ts";

/** The one WhatsApp has in the App Store and on its own site. */
export const WHATSAPP_BUNDLE_ID = "net.whatsapp.WhatsApp";
const OPEN_TIMEOUT_MS = 20_000;
const START_WAIT_MS = 20_000;
/** One that was only just started takes its time. */
const QUIT_WAIT_MS = 45_000;
const SHOW_WAIT_MS = 5000;
/** WhatsApp connects and reads its database first. */
const SETTLE_MS = 3000;
/** Just under the five minutes between two passes while nobody looks, so that none is missed. */
const LOOK_AGAIN_AFTER_MS = 4 * 60_000;
/** A WhatsApp that restarts by itself is closed for a moment too. */
const REOPEN_AFTER_MS = 5000;
/** WhatsApp may still be passing on what it was handed last. */
const REST_MS = 30_000;
/** The same rest before a restart nobody asked for, which has no hurry. */
const LONG_REST_MS = 2 * 60_000;
const REST_INTERVAL_MS = 1000;

let lookAgainAtMs = 0;
let lastNeededAtMs = 0;
/** Sends and window tasks that are underway. */
let runningUses = 0;
let latestWish = 0;
/** The WhatsApp whose pace was set last. */
let paced: { readonly pid: number; readonly isQuiet: boolean } | undefined;
let lastChange: Promise<unknown> = Promise.resolve();
let stopWatching: (() => void) | undefined;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let reopenTimer: ReturnType<typeof setTimeout> | undefined;

const readWhatsApp = () => readAppProcess(WHATSAPP_BUNDLE_ID);

export async function isWhatsAppOpen(): Promise<boolean> {
  return (await readWhatsApp()).pid !== undefined;
}

/** How WhatsApp runs, as macOS says it. */
export async function readWhatsAppState(): Promise<MacAppState> {
  const { pid, isQuiet } = await readWhatsApp();
  if (pid === undefined) return "closed";
  return isQuiet ? "hidden" : "shown";
}

/** Slows a WhatsApp without a Dock icon down, and one that somebody opened up again. */
async function followPace(): Promise<void> {
  const { pid, isQuiet } = await readWhatsApp();
  if (pid === undefined || (paced?.pid === pid && paced.isQuiet === isQuiet)) return;
  paced = { pid, isQuiet };
  await setBackgroundPace(pid, isQuiet);
}

function reopenSoon(): void {
  clearTimeout(reopenTimer);
  reopenTimer = setTimeout(() => {
    lookAgainAtMs = 0;
    void keepWhatsAppOpen();
  }, REOPEN_AFTER_MS);
  reopenTimer.unref();
}

/** Starts WhatsApp again once somebody quit it, and sets the pace of one that runs. */
async function followChange(): Promise<void> {
  if (await isWhatsAppOpen()) await followPace();
  else reopenSoon();
}

function followWhatsApp(): void {
  if (stopWatching !== undefined) return;
  const app = { bundleId: WHATSAPP_BUNDLE_ID, name: "WhatsApp", getPid: () => paced?.pid };
  stopWatching = watchApp(app, () => void followChange());
  process.once("exit", stopWatching);
  void followPace();
}

/** Leaves WhatsApp to the person, on all cores, once Airdust no longer reads it. */
export function stopFollowingWhatsApp(): void {
  latestWish += 1;
  clearTimeout(hideTimer);
  clearTimeout(reopenTimer);
  if (stopWatching === undefined) return;
  stopWatching();
  process.off("exit", stopWatching);
  stopWatching = undefined;
  if (paced?.isQuiet === true) void setBackgroundPace(paced.pid, false);
  paced = undefined;
}

/** Has everything that needs WhatsApp wait while it starts or quits. */
function changeWhatsApp<T>(run: () => Promise<T>): Promise<T> {
  const change = lastChange.then(run);
  lastChange = change.catch(() => undefined);
  return change;
}

/** Starts WhatsApp without a Dock icon, or hidden with one where macOS does not allow that. */
async function startQuietly(): Promise<boolean> {
  if (await isWhatsAppOpen()) return true;
  if (!(await startInBackground("WhatsApp", WHATSAPP_BUNDLE_ID))) return false;
  if (!(await waitUntil(isWhatsAppOpen, START_WAIT_MS))) return false;
  await followPace();
  await NodeTimersPromises.setTimeout(SETTLE_MS);
  return true;
}

/**
 * Starts WhatsApp out of sight when it is closed, and says whether it is open then. Only while it
 * is open does it write what was sent in its database.
 */
export async function openWhatsAppHidden(): Promise<boolean> {
  lastNeededAtMs = Date.now();
  return changeWhatsApp(startQuietly);
}

/**
 * Starts WhatsApp out of sight when it was closed, as nothing new gets in its database otherwise.
 * Looks every four minutes at most, or soon after it was quit, and leaves it closed while offline.
 */
export async function keepWhatsAppOpen(): Promise<void> {
  followWhatsApp();
  if (Date.now() < lookAgainAtMs || areChatRequestsPaused()) return;
  lookAgainAtMs = Date.now() + LOOK_AGAIN_AFTER_MS;
  if (await changeWhatsApp(startQuietly)) return;
  process.stderr.write("[airdustd] WhatsApp was closed and could not be started\n");
}

/** Takes WhatsApp out of the Dock. macOS only does that at a start, so an open one quits first. */
async function restartQuietly(): Promise<void> {
  if ((await readWhatsAppState()) === "shown") {
    await askQuietLauncher("quit", WHATSAPP_BUNDLE_ID);
    if (!(await waitUntil(async () => !(await isWhatsAppOpen()), QUIT_WAIT_MS))) {
      throw new KnownFailure("WhatsApp did not quit. It may be asking you something.");
    }
  }
  if (!(await startQuietly())) throw new Error("WhatsApp did not start");
  if ((await readWhatsAppState()) === "shown") throw new Error("macOS left WhatsApp in the Dock");
}

/** Whether WhatsApp had that long to pass on what it was handed, and nothing uses it now. */
function hasRested(restMs: number): boolean {
  return runningUses === 0 && Date.now() >= lastNeededAtMs + restMs;
}

/** Hides WhatsApp once it has passed on what it was handed, unless it is to be shown meanwhile. */
export async function hideWhatsApp(): Promise<void> {
  latestWish += 1;
  const wish = latestWish;
  while (!hasRested(REST_MS)) {
    await NodeTimersPromises.setTimeout(REST_INTERVAL_MS);
  }
  await changeWhatsApp(async () => {
    if (wish === latestWish) await restartQuietly();
  });
}

/** Opens WhatsApp as any other app, in front and with its Dock icon. */
export async function showWhatsApp(): Promise<void> {
  latestWish += 1;
  clearTimeout(hideTimer);
  await changeWhatsApp(async () => {
    await readProgram("/usr/bin/open", ["-b", WHATSAPP_BUNDLE_ID], OPEN_TIMEOUT_MS);
    const isShown = async () => (await readWhatsAppState()) === "shown";
    if (!(await waitUntil(isShown, SHOW_WAIT_MS))) throw new Error("WhatsApp did not open");
  });
}

function hideAgainLater(shownPid: number): void {
  clearTimeout(hideTimer);
  if (stopWatching === undefined) return;
  hideTimer = setTimeout(() => void hideAgain(shownPid), LONG_REST_MS);
  hideTimer.unref();
}

/** Leaves a WhatsApp alone that somebody has opened by now. */
async function hideAgain(shownPid: number): Promise<void> {
  if (!hasRested(LONG_REST_MS) || areChatRequestsPaused()) {
    hideAgainLater(shownPid);
    return;
  }
  try {
    await changeWhatsApp(async () => {
      const { pid, isHidden } = await readWhatsApp();
      if (pid === shownPid && isHidden) await restartQuietly();
    });
  } catch (error) {
    process.stderr.write(`[airdustd] WhatsApp stayed in the Dock: ${String(error)}\n`);
  }
}

/** Runs something that hands WhatsApp a message or uses its window, which must not quit meanwhile. */
export async function whileUsingWhatsApp<T>(run: () => Promise<T>): Promise<T> {
  runningUses += 1;
  try {
    return await run();
  } finally {
    runningUses -= 1;
    lastNeededAtMs = Date.now();
  }
}

/**
 * Runs something that uses WhatsApp's window, at full pace so that it is over soon. A WhatsApp that
 * got its Dock icon back meanwhile is started again without one a while later.
 */
export async function withQuietWhatsApp<T>(run: () => Promise<T>): Promise<T> {
  const before = await readWhatsApp();
  if (before.isQuiet && before.pid !== undefined) await setBackgroundPace(before.pid, false);
  try {
    return await whileUsingWhatsApp(run);
  } finally {
    const { pid, isQuiet } = await readWhatsApp();
    if (isQuiet && pid !== undefined) await setBackgroundPace(pid, true);
    if (before.isQuiet && !isQuiet && pid !== undefined) hideAgainLater(pid);
  }
}
