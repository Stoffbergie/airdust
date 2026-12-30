// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import type { AppleMailState } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import { HUGE_MAIL_MB, LARGE_MAIL_MB, measureMail } from "../adapters/mail/mailMemory.ts";
import {
  type AppProcess,
  isMaildustRunning,
  isMailRunning,
  MAIL_BUNDLE_ID,
  readMailProcess,
  readProgram,
  readRunningMs,
} from "../adapters/mail/mailProcess.ts";
import type { MailScriptingWorker } from "../adapters/mail/mailScripting.ts";
import { closeQuietViewers } from "../adapters/mail/mailViewers.ts";
import { watchMail } from "../adapters/mail/mailWatch.ts";
import { startMailIfClosed, startMailInBackground, waitUntil } from "../adapters/mail/openMail.ts";
import { askQuietLauncher } from "../adapters/mail/quietLauncher.ts";
import { isMailGoingOut } from "../outbox/waitingMail.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** Long enough after a login for Maildust, or for Mail itself, to have started Mail already. */
const FIRST_START_DELAY_MS = 20_000;
/** A Mail that restarts is closed for a moment, which is no news. */
const CLOSED_SETTLE_MS = 10_000;
const SHOW_WAIT_MS = 5000;
/** How long after a failed start it is tried again. */
const START_AGAIN_MS = 5 * 60_000;
const QUIT_WAIT_MS = 10_000;
/** Time to answer what Mail asks before it quits. One that quits later was quit by the person. */
const ANSWER_WAIT_MS = 2 * 60_000;
const SENDING_WAIT_MS = 60_000;
/** Mail may still be passing on what it was handed last, unless its sent copy is there. */
const SENT_REST_MS = 30_000;
const SENDING_RETRY_MS = 500;
const PROGRAM_TIMEOUT_MS = 5000;
const MEMORY_CHECK_MS = 30 * 60_000;
const CLOSED_LISTS_SETTLE_MS = 2000;
/** The same rest before a restart nobody asked for, which has no hurry. */
const LONG_SENT_REST_MS = 2 * 60_000;
/** A quiet Mail that is this slow to quit was hanging. The person cannot quit it from the Dock. */
const HANGING_QUIT_MS = 30 * 60_000;

interface QuietMailOptions {
  readonly store: StoreDb;
  readonly runner: MailScriptingWorker;
  readonly onChanged: () => void;
}

/** Lets Mail work on the efficiency cores while nobody looks at it, or on all of them again. */
async function setBackgroundPace(pid: number, isBackground: boolean): Promise<void> {
  const args = [isBackground ? "-b" : "-B", "-p", String(pid)];
  await readProgram("/usr/sbin/taskpolicy", args, PROGRAM_TIMEOUT_MS);
}

/**
 * Keeps Apple Mail running out of sight, so that new mail keeps coming in, and shows or hides it.
 * How Mail runs is always read from macOS and never remembered as a wish, so whatever the person or
 * Maildust did last stands.
 */
export class QuietMail {
  private readonly options: QuietMailOptions;
  private mail: AppProcess | undefined;
  private stopWatching: (() => void) | undefined;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private closedTimer: ReturnType<typeof setTimeout> | undefined;
  private memoryTimer: ReturnType<typeof setInterval> | undefined;
  private tidiedPid: number | undefined;
  private slowQuit: { readonly pid: number; readonly until: number } | undefined;
  private runningChange: Promise<void> | undefined;
  private isUsed = false;
  private isFirstStartMissed = false;
  private showCount = 0;
  private isStopped = false;

  constructor(options: QuietMailOptions) {
    this.options = options;
  }

  /** Begins to follow Mail, and starts it in the background when it is still closed a bit later. */
  start(): void {
    this.stopWatching = watchMail(
      () => this.mail?.pid,
      () => void this.look(),
    );
    this.isUsed = this.isMailUsed();
    void this.look();
    this.startLater(FIRST_START_DELAY_MS);
    this.memoryTimer = setInterval(() => void this.freeMemory(), MEMORY_CHECK_MS);
    this.memoryTimer.unref();
  }

  /** Takes Mail on once an account is read from it, which can be long after the start. */
  followAccounts(): void {
    if (this.stopWatching === undefined || this.isStopped) return;
    const wasUsed = this.isUsed;
    this.isUsed = this.isMailUsed();
    if (wasUsed || !this.isUsed) return;
    void (this.isFirstStartMissed ? this.startIfClosed() : this.look());
  }

  /** How Mail runs, or nothing while that is unknown or no mail is read from it. */
  view(): AppleMailState | undefined {
    if (this.mail === undefined || !this.isMailUsed()) return undefined;
    if (this.mail.pid === undefined) return "closed";
    return this.mail.isQuiet ? "hidden" : "shown";
  }

  /**
   * Opens Mail as any other app, in front and with its Dock icon. It ends nothing, so it waits for
   * no mail and no script, and a hide that still waits for one is dropped. A hide that is already
   * quitting Mail comes first, because Mail would close again otherwise.
   */
  async show(): Promise<void> {
    this.showCount += 1;
    while (this.runningChange !== undefined) await this.runningChange.catch(() => undefined);
    this.slowQuit = undefined;
    const isShown = async () => {
      const { pid, isQuiet } = await readMailProcess();
      return pid !== undefined && !isQuiet;
    };
    try {
      await this.markChanging(async () => {
        await readProgram("/usr/bin/open", ["-b", MAIL_BUNDLE_ID], PROGRAM_TIMEOUT_MS);
        if (!(await waitUntil(isShown, SHOW_WAIT_MS))) throw new Error("Apple Mail did not open");
      });
    } finally {
      await this.look();
    }
  }

  /** Takes Mail out of the Dock. macOS only does that at a start, so an open Mail quits first. */
  async hide(): Promise<void> {
    await this.change(async () => {
      const { pid, isQuiet } = await readMailProcess();
      if (pid !== undefined && !isQuiet) await this.quitMail();
      await this.startQuietly();
    });
  }

  /**
   * Restarts a Mail that runs without a Dock icon, which gives back the memory it gathered, and
   * says whether it did. One that was handed a mail less than `restMs` ago is left alone.
   */
  async restart(restMs = SENT_REST_MS): Promise<boolean> {
    let isRestarted = false;
    await this.change(async () => {
      const { isQuiet } = await readMailProcess();
      if (!isQuiet || isMailGoingOut(this.options.store, restMs)) return;
      await this.quitMail();
      await this.startQuietly();
      isRestarted = true;
    });
    return isRestarted;
  }

  dispose(): void {
    this.isStopped = true;
    clearTimeout(this.startTimer);
    clearTimeout(this.closedTimer);
    clearInterval(this.memoryTimer);
    this.stopWatching?.();
  }

  private isMailUsed(): boolean {
    const account = sqlGet(
      this.options.store.db,
      `SELECT 1 FROM accounts WHERE source = 'mail' AND enabled = 1 LIMIT 1`,
    );
    return account !== undefined;
  }

  private startLater(delayMs: number): void {
    clearTimeout(this.startTimer);
    this.startTimer = setTimeout(() => void this.startIfClosed(), delayMs);
    this.startTimer.unref();
  }

  /** Starts a closed Mail, and again a while later for as long as it does not come up. */
  private async startIfClosed(): Promise<void> {
    if (this.isStopped) return;
    this.isFirstStartMissed = !this.isMailUsed();
    if (this.isFirstStartMissed) return;
    await startMailIfClosed();
    if (!(await waitUntil(isMailRunning, SHOW_WAIT_MS))) this.startLater(START_AGAIN_MS);
    await this.look();
  }

  private async markChanging(run: () => Promise<void>): Promise<void> {
    this.runningChange = run().finally(() => {
      this.runningChange = undefined;
    });
    await this.runningChange;
  }

  /** Has a change wait for a mail that is being sent, and scripts wait for the change. */
  private async change(run: () => Promise<void>): Promise<void> {
    const { store, runner } = this.options;
    const giveUpAt = Date.now() + SENDING_WAIT_MS;
    const { showCount } = this;
    const runUnlessSending = async (): Promise<boolean> => {
      if (this.isStopped || showCount !== this.showCount) return true;
      if (this.runningChange !== undefined || isMailGoingOut(store, SENT_REST_MS)) return false;
      await this.markChanging(run);
      return true;
    };
    try {
      while (!(await runner.runInTurn(runUnlessSending))) {
        if (Date.now() > giveUpAt) throw new KnownFailure("Apple Mail is still sending a mail");
        await NodeTimersPromises.setTimeout(SENDING_RETRY_MS);
      }
    } finally {
      await this.look();
    }
  }

  private async startQuietly(): Promise<void> {
    const isQuiet = async () => (await readMailProcess()).isQuiet;
    if ((await startMailInBackground()) && (await waitUntil(isQuiet, SHOW_WAIT_MS))) return;
    if (await isMailRunning()) throw new Error("macOS left Apple Mail in the Dock");
    this.startLater(START_AGAIN_MS);
    throw new Error("Apple Mail did not start");
  }

  /** Asks Mail to quit the way the Dock does. One that has a question of its own stays open. */
  private async quitMail(): Promise<void> {
    const { pid, isQuiet } = await readMailProcess();
    const answer = await askQuietLauncher("quit");
    if (answer?.startsWith("failed")) throw new Error("Apple Mail could not be asked to quit");
    if (await waitUntil(async () => !(await isMailRunning()), QUIT_WAIT_MS)) return;
    const until = Date.now() + (isQuiet ? HANGING_QUIT_MS : ANSWER_WAIT_MS);
    if (pid !== undefined) this.slowQuit = { pid, until };
    throw new KnownFailure("Apple Mail did not quit. It may be asking you something.");
  }

  /** Whether Mail has only now quit for a change that no longer waits, and has to start again. */
  private hasQuitLate(pid: number | undefined): boolean {
    const { slowQuit } = this;
    if (slowQuit === undefined || slowQuit.pid === pid) return false;
    this.slowQuit = undefined;
    return pid === undefined && Date.now() < slowQuit.until;
  }

  private async look(): Promise<void> {
    const mail = await readMailProcess();
    if (this.isStopped || this.runningChange !== undefined) return;
    clearTimeout(this.closedTimer);
    if (this.hasQuitLate(mail.pid)) {
      void this.startIfClosed();
      return;
    }
    const isJustClosed = mail.pid === undefined && this.view() !== "closed";
    if (isJustClosed) {
      const isStartDue = this.mail === undefined;
      const settleMs = CLOSED_SETTLE_MS + (isStartDue ? FIRST_START_DELAY_MS : 0);
      this.closedTimer = setTimeout(() => void this.confirmClosed(), settleMs);
      this.closedTimer.unref();
      return;
    }
    this.follow(mail);
  }

  private async confirmClosed(): Promise<void> {
    const mail = await readMailProcess();
    if (!this.isStopped && this.runningChange === undefined) this.follow(mail);
  }

  private follow(mail: AppProcess): void {
    const before = this.view();
    const wasQuiet = this.mail?.isQuiet === true;
    const isUsed = this.isMailUsed();
    this.mail = mail;
    if (mail.pid !== undefined && isUsed) {
      clearTimeout(this.startTimer);
      this.isFirstStartMissed = false;
    }
    const isNewlyQuiet = mail.isQuiet && mail.pid !== this.tidiedPid;
    if (mail.pid !== undefined && isNewlyQuiet && isUsed) {
      this.tidiedPid = mail.pid;
      void this.tidy(mail.pid);
    }
    if (mail.pid !== undefined && !mail.isQuiet && wasQuiet) {
      this.tidiedPid = undefined;
      this.slowQuit = undefined;
      void setBackgroundPace(mail.pid, false);
    }
    if (this.view() !== before) this.options.onChanged();
  }

  /** Makes a quiet Mail light. What does not work is tried again when Mail is looked at next. */
  private async tidy(pid: number): Promise<void> {
    const isStillQuiet = () =>
      this.runningChange === undefined && this.mail?.pid === pid && this.mail.isQuiet;
    await setBackgroundPace(pid, true);
    if (await closeQuietViewers(this.options.runner, isStillQuiet)) return;
    if (this.tidiedPid === pid) this.tidiedPid = undefined;
    if (!isStillQuiet()) await setBackgroundPace(pid, false);
  }

  /**
   * Makes a quiet Mail small again when it has grown. Maildust does the same, so it is left to that
   * while it runs, and a Mail that was restarted lately is left alone whoever did it.
   */
  private async freeMemory(): Promise<void> {
    await this.look();
    const { pid, isQuiet } = await readMailProcess();
    if (this.isStopped || pid === undefined || !isQuiet || !this.isMailUsed()) return;
    if (isMailGoingOut(this.options.store, LONG_SENT_REST_MS)) return;
    if ((await isMaildustRunning()) || (await readRunningMs(pid)) < MEMORY_CHECK_MS) return;
    if ((await measureMail(pid)) < LARGE_MAIL_MB || this.isStopped) return;
    await this.tidy(pid);
    await NodeTimersPromises.setTimeout(CLOSED_LISTS_SETTLE_MS);
    if ((await measureMail(pid)) < HUGE_MAIL_MB || this.isStopped) return;
    await this.restart(LONG_SENT_REST_MS).catch((err: unknown) => {
      process.stderr.write(`[airdustd] Mail kept its memory: ${String(err)}\n`);
    });
  }
}
