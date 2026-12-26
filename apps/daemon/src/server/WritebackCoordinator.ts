// @effect-diagnostics globalTimers:off globalDate:off
import { refreshInviteInbox } from "../adapters/calendar/inviteInbox.ts";
import { MailAnswerCheck } from "../adapters/mail/MailAnswerCheck.ts";
import { hasSentCopy, hasSentCopyByMessageId } from "../adapters/mail/mailEnvelopeLookup.ts";
import { MailScriptingWorker } from "../adapters/mail/mailScripting.ts";
import { UncertainMeetingCheck } from "../adapters/teams/teamsMeetingCheck.ts";
import type { HeldChats } from "../outbox/chatOutboxReconcile.ts";
import { ConversationLooks } from "../outbox/ConversationLooks.ts";
import type { MeetingCalendar } from "../outbox/mailMeeting.ts";
import { dispatchPendingOutbox, reconcileUncertainMailOutbox } from "../outbox/outboxDispatcher.ts";
import { removeUnusedFiles } from "../outbox/outgoingFiles.ts";
import { nextSendAt } from "../outbox/sendGrace.ts";
import { holdForNetwork } from "../outbox/waitingForNetwork.ts";
import { hasQueuedMail, stopWaitingForMail } from "../outbox/waitingMail.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";
import { MailTriageWriteback } from "./MailTriageWriteback.ts";

const SWEEP_MARGIN_MS = 50;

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
  private readonly looks: ConversationLooks;
  /** Changes Apple Calendar for an invite that goes out by mail. */
  calendar: MeetingCalendar | undefined;
  private outboxTimer: ReturnType<typeof setTimeout> | undefined;
  private outboxInFlight = false;
  private outboxAskedAgain = false;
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
    this.mailTriage = new MailTriageWriteback({
      store: args.store,
      mode: args.mode,
      runner: this.mailRunner,
      onNotify: args.onNotify,
    });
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

  async runOutboxTick(): Promise<void> {
    if (this.closed || this.mode !== "live") return;
    if (this.outboxInFlight) {
      this.outboxAskedAgain = true;
      return;
    }
    this.outboxInFlight = true;
    this.outboxAskedAgain = false;
    try {
      this.connectivity.checkLink();
      const before = this.store.revision;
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
        });
        this.outboxAskedAgain ||= hasMore;
      }
      this.tellChanges(before);
      void this.checkMeetings();
    } catch {
      void 0;
    } finally {
      this.outboxInFlight = false;
      if (this.outboxAskedAgain) void this.runOutboxTick();
      else this.scheduleOutboxSweep();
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
    removeUnusedFiles(this.store, this.dataDir);
  }

  /** Sends the next message once it can no longer be undone, or has it wait while offline. */
  scheduleOutboxSweep(): void {
    if (this.closed || this.mode !== "live" || !this.store.allowSend) {
      return;
    }
    this.connectivity.checkLink();
    if (this.connectivity.isOffline()) holdForNetwork(this.store);
    if (this.outboxTimer !== undefined) {
      clearTimeout(this.outboxTimer);
      this.outboxTimer = undefined;
    }
    const now = Date.now();
    const next = nextSendAt(this.store, now - SWEEP_MARGIN_MS);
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
    this.closed = true;
    this.looks.stop();
    this.mailTriage.dispose();
    if (this.outboxTimer !== undefined) {
      clearTimeout(this.outboxTimer);
      this.outboxTimer = undefined;
    }
    this.mailRunner.dispose();
  }
}
