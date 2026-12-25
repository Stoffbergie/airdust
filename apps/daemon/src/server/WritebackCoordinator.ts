// @effect-diagnostics globalTimers:off
import { MailAnswerCheck } from "../adapters/mail/MailAnswerCheck.ts";
import { hasSentCopy, hasSentCopyByMessageId } from "../adapters/mail/mailEnvelopeLookup.ts";
import { MailScriptingWorker } from "../adapters/mail/mailScripting.ts";
import { dispatchPendingOutbox, reconcileUncertainMailOutbox } from "../outbox/outboxDispatcher.ts";
import { removeUnusedFiles } from "../outbox/outgoingFiles.ts";
import { holdUnansweredMail } from "../outbox/waitingMail.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { MailTriageWriteback } from "./MailTriageWriteback.ts";

/** Coordinates gated native Mail writeback and single-dispatcher outbox delivery. */
export class WritebackCoordinator {
  private readonly mailRunner = new MailScriptingWorker();
  private readonly mailAnswerCheck = new MailAnswerCheck(this.mailRunner, () => {
    if (this.outboxInFlight) this.scheduleOutboxSweep();
    else void this.runOutboxTick();
  });
  readonly mailTriage: MailTriageWriteback;
  private outboxTimer: ReturnType<typeof setTimeout> | undefined;
  private outboxInFlight = false;
  private closed = false;
  private readonly store: StoreDb;
  private readonly mode: "live" | "local-fixtures";
  private readonly dataDir: string;
  private readonly isChatReady: () => boolean;
  private readonly onNotify: () => void;

  constructor(args: {
    readonly store: StoreDb;
    readonly mode: "live" | "local-fixtures";
    readonly dataDir: string;
    readonly isChatReady: () => boolean;
    readonly onNotify: () => void;
  }) {
    this.store = args.store;
    this.mode = args.mode;
    this.dataDir = args.dataDir;
    this.isChatReady = args.isChatReady;
    this.onNotify = args.onNotify;
    this.mailTriage = new MailTriageWriteback({
      store: args.store,
      mode: args.mode,
      runner: this.mailRunner,
      onNotify: args.onNotify,
    });
  }

  async runOutboxTick(): Promise<void> {
    if (this.closed || this.mode !== "live" || this.outboxInFlight) {
      return;
    }
    this.outboxInFlight = true;
    try {
      const before = this.store.revision;
      reconcileUncertainMailOutbox(this.store, hasSentCopyByMessageId);
      if (this.store.allowSend) {
        await dispatchPendingOutbox(this.store, {
          mode: this.mode,
          dataDir: this.dataDir,
          runner: this.mailRunner,
          hasSentCopy,
          holdChat: !this.isChatReady(),
          holdMail: await holdUnansweredMail(this.store, () => this.mailAnswerCheck.isAnswered()),
        });
      }
      if (this.store.revision !== before && !this.closed) {
        this.onNotify();
        removeUnusedFiles(this.store, this.dataDir);
      }
    } catch {
      void 0;
    } finally {
      this.outboxInFlight = false;
    }
  }

  scheduleOutboxSweep(): void {
    if (this.closed || this.mode !== "live" || !this.store.allowSend) {
      return;
    }
    if (this.outboxTimer !== undefined) {
      clearTimeout(this.outboxTimer);
    }
    this.outboxTimer = setTimeout(() => {
      this.outboxTimer = undefined;
      void this.runOutboxTick();
    }, 5_500);
    this.outboxTimer.unref();
  }

  dispose(): void {
    this.closed = true;
    this.mailTriage.dispose();
    if (this.outboxTimer !== undefined) {
      clearTimeout(this.outboxTimer);
      this.outboxTimer = undefined;
    }
    this.mailRunner.dispose();
  }
}
