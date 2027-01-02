// @effect-diagnostics globalTimers:off globalDate:off
import type { InboxTriageResult, MailAccessNews } from "@airdust/contracts";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { recordStep } from "../../feedback/traceRecorder.ts";
import type { MailChange, MailMoveBack, MailTargetFolder } from "../../mailApp.ts";
import { GivenMailMoves } from "./GivenMailMoves.ts";
import type { MailScriptRunner } from "./mailScripting.ts";
import {
  isMoveBack,
  type MailWritebackResult,
  planMailWriteback,
  runMailWriteback,
} from "./mailWriteback.ts";
import {
  cancelMailMove,
  claimDueMailWriteback,
  completeMailWriteback,
  discardWaitingMailWriteback,
  dropMailWriteback,
  enqueueMailWriteback,
  giveUpMailWriteback,
  isAwaitingThread,
  nextMailWritebackAt,
  readMailSender,
  readWaitingMailFolder,
  type QueuedMailWriteback,
  resumeInterruptedMailWriteback,
  retryMailWriteback,
} from "./MailWritebackQueue.ts";

/** Time to move something back to the inbox before Apple Mail moves it. */
const MOVE_DELAY_MS = 10_000;
const RETRY_DELAY_MS = 15_000;
/** Time before a Mail that did not come up is started again, or asked again for a read mark. */
const START_AGAIN_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

function describeFailure(result: MailWritebackResult): string | undefined {
  if (result.status === "refused" || result.status === "closed") return result.status;
  if (result.status !== "unavailable") return undefined;
  return result.automationDenied ? "denied" : "did not answer";
}

/** Carries mail triage to Apple Mail from a durable queue that survives restarts and a closed Mail. */
export class MailTriageWriteback {
  private readonly store: StoreDb;
  private readonly mode: "live" | "local-fixtures";
  private readonly runner: MailScriptRunner;
  private readonly onNotify: () => void;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pausedUntil = 0;
  private automationDenied = false;
  /** Whether the person heard that macOS stops moves, since it last allowed a change. */
  private isDenialTold = false;
  /** What the window was not told yet. */
  private accessNews: MailAccessNews | null = null;
  /** The conversations with a move Apple Mail was asked for, which does not start it again. */
  private readonly askedMoves = new Set<string>();
  private readonly givenMoves = new GivenMailMoves();
  private startMailAfter = 0;
  private isMailClosed = false;
  private flushing = false;
  private closed = false;

  constructor(args: {
    readonly store: StoreDb;
    readonly mode: "live" | "local-fixtures";
    readonly runner: MailScriptRunner;
    readonly onNotify: () => void;
  }) {
    this.store = args.store;
    this.mode = args.mode;
    this.runner = args.runner;
    this.onNotify = args.onNotify;
    resumeInterruptedMailWriteback(this.store);
    this.schedule();
  }

  /** Queues a change for Apple Mail. A move waits a little, so that it can be taken back. */
  record(inboxId: string, change: MailChange): InboxTriageResult["mail"] {
    const { action } = change;
    const isMove = action === "trash" || action === "archive" || action === "folder";
    if (this.closed || this.mode !== "live" || !this.isAllowed(action)) return "local";
    const messages = planMailWriteback(this.store, { inboxId, action });
    if (messages.length === 0) {
      if (isMove) this.givenMoves.stopBacks(inboxId);
      return "local";
    }
    const runAt = Date.now() + (isMove ? MOVE_DELAY_MS : 0);
    enqueueMailWriteback(this.store, { ...change, inboxId, messages, runAt });
    if (isMove) {
      this.askedMoves.delete(inboxId);
      this.givenMoves.start(inboxId);
      this.startMailAfter = 0;
    }
    this.schedule();
    if (!this.automationDenied) return "queued";
    if (isMove) this.isDenialTold = true;
    return "blocked";
  }

  /** Tells once that macOS stopped a queued move, or lets Airdust change Apple Mail again. */
  takeAccessNews(): MailAccessNews | null {
    const news = this.accessNews;
    this.accessNews = null;
    return news;
  }

  private noteAccess(result: MailWritebackResult, entry: QueuedMailWriteback): void {
    this.automationDenied = result.status === "unavailable" && result.automationDenied;
    const hasMailAnswered = result.status === "done" || result.status === "refused";
    if (this.isDenialTold && hasMailAnswered) this.tellAccess("allowed");
    if (!this.isDenialTold && this.automationDenied && entry.aspect === "move") {
      this.tellAccess("denied");
    }
  }

  private tellAccess(news: MailAccessNews): void {
    this.isDenialTold = news === "denied";
    this.accessNews = news;
    this.store.bumpRevision();
    this.onNotify();
  }

  /** What is read or marked unread here always is in Apple Mail too. The rest has a switch. */
  private isAllowed(action: MailChange["action"]): boolean {
    const isReadMark = action === "markRead" || action === "markUnread";
    return isReadMark || this.store.safety.allowMailChanges;
  }

  cancelMove(inboxId: string): boolean {
    return cancelMailMove(this.store, inboxId);
  }

  readWaitingFolder(inboxId: string): MailTargetFolder | undefined {
    return readWaitingMailFolder(this.store, inboxId);
  }

  readMoveId(inboxId: string): number | undefined {
    return this.givenMoves.readLastId(inboxId);
  }

  /**
   * Has Apple Mail move back what it was given since the move `since`. While the inbox still shows
   * the conversation, the index may not know of its move yet.
   */
  moveBack(inboxId: string, since: number | undefined): MailMoveBack {
    if (this.closed || !this.isAllowed("folder")) return "none";
    const back = this.givenMoves.askBack(inboxId, since);
    if (back === "unsure") return "unsure";
    if (back === undefined) return this.givenMoves.isComingBack(inboxId) ? "coming" : "none";
    this.askedMoves.delete(inboxId);
    const isStillShown = readMailSender(this.store, inboxId) !== undefined;
    const runAt = Date.now() + (isStillShown ? MOVE_DELAY_MS : 0);
    enqueueMailWriteback(this.store, { action: "folder", ...back, inboxId, runAt });
    this.schedule();
    return "coming";
  }

  private schedule(): void {
    if (this.closed || this.flushing) return;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    const nextAt = nextMailWritebackAt(this.store);
    if (nextAt === undefined) {
      this.askedMoves.clear();
      return;
    }
    this.flushIn(Math.max(0, Math.max(nextAt, this.pausedUntil) - Date.now()));
  }

  private flushIn(delay: number): void {
    if (this.closed) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.flush().catch(() => this.flushIn(RETRY_DELAY_MS));
    }, delay);
    this.timer.unref();
  }

  private async flush(): Promise<void> {
    if (this.closed) return;
    if (!this.store.safety.allowMailChanges && discardWaitingMailWriteback(this.store)) {
      this.onNotify();
    }
    this.flushing = true;
    this.isMailClosed = false;
    try {
      resumeInterruptedMailWriteback(this.store);
      let entry = claimDueMailWriteback(this.store, Date.now());
      while (entry !== undefined && (await this.apply(entry))) {
        entry = claimDueMailWriteback(this.store, Date.now());
      }
    } finally {
      this.flushing = false;
    }
    this.schedule();
  }

  /** Tries a change, and remembers a move from when it starts, as it can be undone from then on. */
  private async run(entry: QueuedMailWriteback): Promise<MailWritebackResult> {
    if (entry.aspect !== "move" || isMoveBack(entry)) return this.tryChange(entry);
    const { inboxId, messages } = entry;
    const sender = readMailSender(this.store, inboxId);
    const isFirstTry = sender !== undefined && this.givenMoves.note(inboxId, messages, sender);
    const result = await this.tryChange(entry);
    const hadNothing = result.status === "closed" || result.status === "unasked";
    if (isFirstTry && hadNothing) this.givenMoves.forgetLast(inboxId);
    if (!hadNothing) this.givenMoves.end(inboxId);
    return result;
  }

  /** Tries a change. A closed Mail is only started for a move it was not asked for yet. */
  private async tryChange(entry: QueuedMailWriteback): Promise<MailWritebackResult> {
    const isUnasked = entry.aspect === "move" && !this.askedMoves.has(entry.inboxId);
    const canStartMail = isUnasked && Date.now() >= this.startMailAfter;
    if (this.isMailClosed && !canStartMail) return { status: "closed" };
    const startedAt = Date.now();
    const result = await runMailWriteback({
      ...entry,
      runner: this.runner,
      canStartMail,
      movedAt: isMoveBack(entry) ? this.givenMoves.readEndedAt(entry.inboxId) : undefined,
      isAllowed: () => !this.closed && this.isAllowed(entry.action),
    }).catch(() => ({ status: "unavailable", automationDenied: false }) as const);
    if (result.status !== "unasked") {
      recordStep({
        kind: "mail",
        name: entry.action,
        params: { id: entry.inboxId },
        startedAt,
        error: describeFailure(result),
      });
    }
    if (canStartMail && result.status === "closed") {
      this.startMailAfter = Date.now() + START_AGAIN_MS;
    }
    return result;
  }

  /** Makes a change, or puts it back to wait. Says whether the changes after it can go on. */
  private async apply(entry: QueuedMailWriteback): Promise<boolean> {
    const result = await this.run(entry);
    if (this.closed) return false;
    if (result.status === "unknown") {
      const next = { runAt: Date.now() + RETRY_DELAY_MS, attempts: entry.attempts };
      retryMailWriteback(this.store, entry, next);
      return true;
    }
    this.isMailClosed = result.status === "closed";
    this.noteAccess(result, entry);
    const wasAsked = result.status !== "closed" && result.status !== "unasked";
    if (entry.aspect === "move" && wasAsked) this.askedMoves.add(entry.inboxId);
    if (result.status === "done") {
      completeMailWriteback(this.store, entry, Date.now());
      if (isMoveBack(entry)) this.givenMoves.forgetBacks(entry.inboxId);
      return true;
    }
    if (!this.isAllowed(entry.action)) {
      this.stopSwitchedOff(entry);
      return true;
    }
    const runAt = Date.now() + RETRY_DELAY_MS;
    if (result.status !== "refused") {
      if (result.status !== "closed") this.pausedUntil = runAt;
      this.retryWhenReachable(entry, runAt);
      return result.status === "closed";
    }
    this.retryRefused(entry, runAt);
    return true;
  }

  /** Puts a refused change back to wait, or gives up on it after too many tries. */
  private retryRefused(entry: QueuedMailWriteback, runAt: number): void {
    const attempts = isAwaitingThread(this.store, entry) ? entry.attempts : entry.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      if (isMoveBack(entry)) this.givenMoves.forgetBacks(entry.inboxId);
      giveUpMailWriteback(this.store, entry);
      this.onNotify();
      return;
    }
    retryMailWriteback(this.store, entry, { runAt, attempts });
  }

  /** Puts a change back to wait. Only a move is worth asking for often while Mail is out of reach. */
  private retryWhenReachable(entry: QueuedMailWriteback, soonAt: number): void {
    const isOutOfReach = this.isMailClosed || this.automationDenied;
    const canWait = entry.aspect !== "move" && isOutOfReach;
    const runAt = canWait ? Date.now() + START_AGAIN_MS : soonAt;
    retryMailWriteback(this.store, entry, { runAt, attempts: entry.attempts });
  }

  /** Ends a change that was running when changes to Apple Mail were switched off. */
  private stopSwitchedOff(entry: QueuedMailWriteback): void {
    if (entry.action !== "folder") {
      dropMailWriteback(this.store, entry);
      return;
    }
    giveUpMailWriteback(this.store, entry);
    this.onNotify();
  }

  dispose(): void {
    this.closed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
