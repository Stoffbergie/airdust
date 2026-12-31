// @effect-diagnostics globalTimers:off globalDate:off
import { refreshInviteInbox } from "../adapters/calendar/inviteInbox.ts";
import { MailAnswerCheck } from "../adapters/mail/MailAnswerCheck.ts";
import { hasSentCopy, hasSentCopyByMessageId } from "../adapters/mail/mailEnvelopeLookup.ts";
import { MailScriptingWorker } from "../adapters/mail/mailScripting.ts";
import { UncertainMeetingCheck } from "../adapters/teams/teamsMeetingCheck.ts";
import { FeedbackDesk } from "../feedback/FeedbackDesk.ts";
import type { HeldChats } from "../outbox/chatOutboxReconcile.ts";
import { ConversationLooks } from "../outbox/ConversationLooks.ts";
import type { MeetingCalendar } from "../outbox/makeCalendarEvent.ts";
import { dispatchPendingOutbox } from "../outbox/outboxDispatcher.ts";
import type { OutboxLane } from "../outbox/outboxLanes.ts";
import { removeUnusedFiles } from "../outbox/outgoingFiles.ts";
import { reconcileUncertainMailOutbox } from "../outbox/reconcileUncertainMail.ts";
import { nextSendAt } from "../outbox/sendGrace.ts";
import { takeBackAgentReplies } from "../outbox/takeBackReplies.ts";
import { hasQueuedMail, stopWaitingForMail } from "../outbox/waitingMail.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";
import { MailTriageWriteback } from "./MailTriageWriteback.ts";
import { QuietMail } from "./QuietMail.ts";

const SWEEP_MARGIN_MS = 50;
const LANES = ["with_files", "whatsapp", "without_files"] as const;

/** Coordinates gated native Mail writeback and single-dispatcher outbox delivery. */
export class WritebackCoordinator {
  private readonly mailRunner = new MailScriptingWorker();
  private readonly mailAnswerCheck = new MailAnswerCheck({
    runner: this.mailRunner,
    isMailWaiting: () => !this.closed && hasQueuedMail(this.store),
    onChange: () => void this.runOutboxTick(),
  });
  private readonly meetingCheck = new UncertainMeetingCheck();
  readonly mailTriage: MailTriageWriteback;
  readonly quietMail: QuietMail | undefined;
  readonly feedback: FeedbackDesk;
  private readonly looks: ConversationLooks;
  /** Changes Apple Calendar for an invite that goes out by mail. */
  calendar: MeetingCalendar | undefined;
  private outboxTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly lanes: Record<OutboxLane, { isBusy: boolean; isAskedAgain: boolean }> = {
    with_files: { isBusy: false, isAskedAgain: false },
    whatsapp: { isBusy: false, isAskedAgain: false },
    without_files: { isBusy: false, isAskedAgain: false },
  };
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
      onChanged: () => {
        args.onNotify();
        void this.runOutboxTick();
      },
    });
  }

  /** Mail may have been closed during a time offline, and only fetches mail while it is open. */
  askMailAgain(): void {
    this.mailAnswerCheck.askAgain();
  }

  /** Sends what is due. Slow messages go on by themselves, so no other chat waits. */
  async runOutboxTick(): Promise<void> {
    await Promise.all(LANES.map((name) => this.runLane(name)));
  }

  private async runLane(name: OutboxLane): Promise<void> {
    if (this.closed || this.mode !== "live") return;
    const lane = this.lanes[name];
    if (lane.isBusy) {
      lane.isAskedAgain = true;
      return;
    }
    lane.isBusy = true;
    lane.isAskedAgain = false;
    try {
      this.connectivity.checkLink();
      let reported = this.store.revision;
      if (this.connectivity.isOffline() && !this.mailAnswerCheck.isQuiet) {
        stopWaitingForMail(this.store);
      }
      reconcileUncertainMailOutbox(this.store, hasSentCopyByMessageId);
      this.looks.start();
      if (this.store.allowSend) {
        const { hasMore } = await dispatchPendingOutbox(this.store, {
          mode: this.mode,
          dataDir: this.dataDir,
          runner: this.mailRunner,
          hasSentCopy,
          heldChatSources: this.heldChatSources,
          checkMail: this.mailAnswerCheck.check,
          isOffline: () => this.connectivity.isOffline(),
          calendar: this.calendar,
          lane: name,
          onSettled: () => {
            this.tellChanges(reported);
            reported = this.store.revision;
            for (const other of LANES) if (other !== name) void this.runLane(other);
          },
        });
        lane.isAskedAgain ||= hasMore;
      }
      this.tellChanges(reported);
      void this.checkMeetings();
    } catch {
      void 0;
    } finally {
      lane.isBusy = false;
      if (lane.isAskedAgain) void this.runLane(name);
      else this.scheduleOutboxSweep(Date.now() - SWEEP_MARGIN_MS);
    }
  }

  /** Asks Teams on its own time, so a slow answer holds up no mail or message. */
  private async checkMeetings(): Promise<void> {
    if (this.connectivity.isOffline()) return;
    const before = this.store.revision;
    try {
      await this.meetingCheck.run(this.store);
      this.tellChanges(before);
    } catch (err) {
      process.stderr.write(`[airdustd] could not check sent meetings: ${String(err)}\n`);
    }
  }

  private tellChanges(revisionBefore: number): void {
    if (this.closed || this.store.revision === revisionBefore) return;
    refreshInviteInbox(this.store, Date.now());
    this.onNotify();
    try {
      removeUnusedFiles(this.store, this.dataDir);
    } catch (err) {
      process.stderr.write(`[airdustd] could not clean unused files: ${String(err)}\n`);
    }
  }

  /**
   * Sends the next message once it can no longer be undone, or has it wait while offline. Leaves
   * out what was due before `dueAfterMs`, so that a message that stays queued is not tried on and
   * on.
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
    this.looks.stop();
    this.mailTriage.dispose();
    this.quietMail?.dispose();
    if (this.outboxTimer !== undefined) {
      clearTimeout(this.outboxTimer);
      this.outboxTimer = undefined;
    }
    this.mailRunner.dispose();
  }
}
