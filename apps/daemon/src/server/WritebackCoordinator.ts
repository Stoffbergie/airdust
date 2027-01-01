// @effect-diagnostics globalTimers:off globalDate:off
import { refreshInviteInbox } from "../adapters/calendar/inviteInbox.ts";
import { MailAnswerCheck } from "../adapters/mail/MailAnswerCheck.ts";
import { hasSentCopy } from "../adapters/mail/mailEnvelopeLookup.ts";
import { MailScriptingWorker } from "../adapters/mail/mailScripting.ts";
import { MailTriageWriteback } from "../adapters/mail/MailTriageWriteback.ts";
import { QuietMail } from "../adapters/mail/QuietMail.ts";
import { FeedbackDesk } from "../feedback/FeedbackDesk.ts";
import type { HeldChats } from "../outbox/chatOutboxReconcile.ts";
import { ConversationLooks } from "../outbox/ConversationLooks.ts";
import { DoubtSettler } from "../outbox/DoubtSettler.ts";
import type { MeetingCalendar } from "../outbox/makeCalendarEvent.ts";
import { OutboxQueues } from "../outbox/OutboxQueues.ts";
import { removeUnusedFiles } from "../outbox/outgoingFiles.ts";
import { nextSendAt } from "../outbox/sendTimes.ts";
import { takeBackAgentReplies } from "../outbox/takeBackReplies.ts";
import { hasQueuedMail, stopWaitingForMail } from "../outbox/waitingMail.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";

const SWEEP_MARGIN_MS = 50;

/** Coordinates gated native Mail writeback and single-dispatcher outbox delivery. */
export class WritebackCoordinator {
  private readonly mailRunner = new MailScriptingWorker();
  private readonly mailAnswerCheck = new MailAnswerCheck({
    runner: this.mailRunner,
    isMailWaiting: () => !this.closed && hasQueuedMail(this.store),
    onChange: () => void this.runOutboxTick(),
  });
  readonly mailTriage: MailTriageWriteback;
  readonly quietMail: QuietMail | undefined;
  readonly feedback: FeedbackDesk;
  private readonly looks: ConversationLooks;
  private readonly doubts: DoubtSettler;
  /** Changes Apple Calendar for an invite that goes out by mail. */
  calendar: MeetingCalendar | undefined;
  private outboxTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly queues: OutboxQueues;
  private closed = false;
  private readonly store: StoreDb;
  private readonly mode: "live" | "local-fixtures";
  private readonly dataDir: string;
  private readonly heldChatSources: HeldChats;
  private readonly connectivity: Connectivity;
  private readonly onNotify: () => void;

  constructor(args: {
    readonly store: StoreDb;
    readonly mode: "live" | "local-fixtures";
    readonly dataDir: string;
    readonly heldChatSources: HeldChats;
    readonly connectivity: Connectivity;
    readonly onNotify: () => void;
  }) {
    this.store = args.store;
    this.mode = args.mode;
    this.dataDir = args.dataDir;
    this.heldChatSources = args.heldChatSources;
    this.connectivity = args.connectivity;
    this.onNotify = args.onNotify;
    this.feedback = new FeedbackDesk({
      dataDir: args.dataDir,
      isLive: args.mode === "live",
      isOffline: () => args.connectivity.isOffline(),
      onChanged: args.onNotify,
    });
    this.mailTriage = new MailTriageWriteback({
      store: args.store,
      mode: args.mode,
      runner: this.mailRunner,
      onNotify: args.onNotify,
    });
    if (args.mode === "live") {
      this.quietMail = new QuietMail({
        store: args.store,
        runner: this.mailRunner,
        onChanged: args.onNotify,
      });
    }
    this.looks = new ConversationLooks({
      store: args.store,
      isOffline: () => args.connectivity.isOffline(),
      checkMail: this.mailAnswerCheck.check,
      isMailCaughtUp: () => args.connectivity.isMailCaughtUp(this.mailAnswerCheck.answeredSinceMs),
      onChanged: this.goOn,
    });
    this.doubts = new DoubtSettler({
      store: args.store,
      runner: this.mailRunner,
      isOffline: () => args.connectivity.isOffline(),
      onChanged: this.goOn,
    });
    this.queues = new OutboxQueues({
      store: args.store,
      readTools: this.readTools,
      onProgress: (revisionBefore) => this.tellChanges(revisionBefore),
      onLaneDone: () => this.planAhead(),
    });
  }

  private readonly readTools = () => ({
    mode: this.mode,
    dataDir: this.dataDir,
    runner: this.mailRunner,
    hasSentCopy,
    heldChatSources: this.heldChatSources,
    checkMail: this.mailAnswerCheck.check,
    isOffline: () => this.connectivity.isOffline(),
    calendar: this.calendar,
  });

  private readonly goOn = (): void => {
    this.tellNews();
    void this.runOutboxTick();
  };

  /** Mail may have been closed during a time offline, and only fetches mail while it is open. */
  askMailAgain(): void {
    this.mailAnswerCheck.askAgain();
  }

  /** Sends what is due. Slow messages go on by themselves, so no other app or account waits. */
  async runOutboxTick(): Promise<void> {
    if (this.closed || this.mode !== "live") return;
    try {
      await this.sendDue();
    } catch (err) {
      process.stderr.write(`[airdustd] could not look at what is queued: ${String(err)}\n`);
    }
  }

  private async sendDue(): Promise<void> {
    const { revision } = this.store;
    this.connectivity.checkLink();
    if (this.connectivity.isOffline() && !this.mailAnswerCheck.isQuiet) {
      stopWaitingForMail(this.store);
    }
    this.looks.start();
    const sending = this.queues.run();
    this.tellChanges(revision);
    this.planAhead();
    await sending;
  }

  /** Looks for what is in doubt, and comes back when the next message is due. */
  private planAhead(): void {
    if (this.closed) return;
    this.doubts.start();
    this.scheduleOutboxSweep(Date.now() - SWEEP_MARGIN_MS);
  }

  private tellChanges(revisionBefore: number): void {
    if (this.store.revision !== revisionBefore) this.tellNews();
  }

  private tellNews(): void {
    if (this.closed) return;
    refreshInviteInbox(this.store, Date.now());
    this.onNotify();
    try {
      removeUnusedFiles(this.store, this.dataDir);
    } catch (err) {
      process.stderr.write(`[airdustd] could not clean unused files: ${String(err)}\n`);
    }
  }

  /** Sends what was just queued right away, before the window asks for anything else. */
  sendQueued(): void {
    this.scheduleOutboxSweep();
    setImmediate(() => void this.runOutboxTick());
  }

  /**
   * Sends the next message when its time comes, or has it wait while offline. Leaves out what was
   * due before `dueAfterMs`, so that a message that stays queued is not tried on and on.
   */
  scheduleOutboxSweep(dueAfterMs = 0): void {
    if (this.closed) return;
    const { revision } = this.store;
    takeBackAgentReplies(this.store);
    this.tellChanges(revision);
    if (this.mode !== "live" || !this.store.allowSend) return;
    this.connectivity.holdOutboxWhileOffline();
    if (this.outboxTimer !== undefined) {
      clearTimeout(this.outboxTimer);
      this.outboxTimer = undefined;
    }
    const now = Date.now();
    const next = nextSendAt(this.store, dueAfterMs);
    if (next === undefined) return;
    this.outboxTimer = setTimeout(
      () => {
        this.outboxTimer = undefined;
        void this.runOutboxTick();
      },
      next - now + SWEEP_MARGIN_MS,
    );
    this.outboxTimer.unref();
  }

  dispose(): void {
    this.feedback.stop();
    this.closed = true;
    this.queues.stop();
    this.looks.stop();
    this.doubts.stop();
    this.mailTriage.dispose();
    this.quietMail?.dispose();
    if (this.outboxTimer !== undefined) {
      clearTimeout(this.outboxTimer);
      this.outboxTimer = undefined;
    }
    this.mailRunner.dispose();
  }
}
