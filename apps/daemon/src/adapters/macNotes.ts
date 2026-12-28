// @effect-diagnostics globalTimers:off
import { type MacNote, NOTIFIER_TIMEOUT_MS, runNotifier } from "./macNotifier.ts";
import { reportSyncError } from "./syncAllProviders.ts";

const RETRY_WAITS_MS = [5_000, 30_000, 2 * 60_000, 10 * 60_000];
/** Trying again does not help without permission, or where there is no notifier. */
const FINAL_ERRORS: ReadonlySet<string> = new Set(["not_allowed", "helper_missing", "not_darwin"]);

interface ChangeResult {
  readonly ok: boolean;
  readonly error?: string | undefined;
  /** The notifications macOS did not take, when it took others. */
  readonly failedIds?: ReadonlyArray<string> | undefined;
}

/** What macOS has yet to be told: a notification to show, or `undefined` for one to take away. */
const waitingNotes = new Map<string, MacNote | undefined>();
let isApplying = false;
let failedTries = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

async function change(payload: object): Promise<ChangeResult> {
  try {
    return await runNotifier<ChangeResult>({
      flag: "--send",
      payload,
      timeoutMs: NOTIFIER_TIMEOUT_MS,
    });
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/** Has a notification wait. It keeps the sound of an earlier version that macOS did not take. */
function queueNote(note: MacNote, missed: MacNote | undefined): void {
  const isQuiet = note.isQuiet === true && (missed === undefined || missed.isQuiet === true);
  waitingNotes.set(note.id, { ...note, isQuiet });
}

/** Reports what went wrong. Returns whether it is worth another try. */
function isWorthRetrying({ ok, error = "unknown" }: ChangeResult): boolean {
  if (ok) return false;
  reportSyncError("notifications", error);
  return !FINAL_ERRORS.has(error);
}

/** Has macOS show and take away what waits. Keeps what failed, unless something newer waits. */
async function applyNotes(): Promise<boolean> {
  const notes = [...waitingNotes];
  waitingNotes.clear();
  const result = await change({
    post: notes.flatMap(([, note]) => note ?? []),
    remove: notes.flatMap(([id, note]) => (note === undefined ? id : [])),
  });
  if (!isWorthRetrying(result)) return true;
  const failed = notes.filter(([id]) => result.failedIds?.includes(id) ?? true);
  for (const [id, note] of failed) {
    const newer = waitingNotes.get(id);
    if (newer !== undefined) queueNote(newer, note);
    else if (!waitingNotes.has(id)) waitingNotes.set(id, note);
  }
  return false;
}

function retryLater(): void {
  const waitMs = RETRY_WAITS_MS[failedTries];
  failedTries += 1;
  if (waitMs !== undefined) {
    retryTimer = setTimeout(() => void applyWaiting(), waitMs);
    retryTimer.unref();
    return;
  }
  failedTries = 0;
  waitingNotes.clear();
}

/** Makes changes one after another, so that a slow one never undoes a later one. */
async function applyWaiting(): Promise<void> {
  if (isApplying) return;
  isApplying = true;
  clearTimeout(retryTimer);
  let isApplied = true;
  while (isApplied && waitingNotes.size > 0) isApplied = await applyNotes();
  isApplying = false;
  if (isApplied) failedTries = 0;
  else retryLater();
}

/**
 * Shows new notifications and takes away others, now or as soon as macOS takes it. A new change
 * begins the waits between tries again.
 */
export function changeMacNotes(changes: {
  readonly post: ReadonlyArray<MacNote>;
  readonly remove: ReadonlyArray<string>;
}): void {
  for (const id of changes.remove) waitingNotes.set(id, undefined);
  for (const note of changes.post) queueNote(note, waitingNotes.get(note.id));
  failedTries = 0;
  void applyWaiting();
}
