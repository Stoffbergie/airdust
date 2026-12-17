// @effect-diagnostics globalTimers:off
import {
  syncCalendarDeleteWriteback,
  syncCalendarUpsertWriteback,
} from "../adapters/calendar/calendarWriteback.ts";
import { hasSentCopyByMessageId } from "../adapters/mail/mailEnvelopeLookup.ts";
import { MailScriptingWorker } from "../adapters/mail/mailScripting.ts";
import {
  applyMailTriageWriteback,
  type MailWritebackAction,
} from "../adapters/mail/mailWriteback.ts";
import { dispatchPendingOutbox, reconcileUncertainMailOutbox } from "../outbox/outboxDispatcher.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const DESTRUCTIVE_MAIL_UNDO_DELAY_MS = 8_000;

/** Coordinates gated native Mail/Calendar writeback and single-dispatcher outbox delivery. */
export class WritebackCoordinator {
  private readonly mailRunner = new MailScriptingWorker();
  private readonly pendingMailTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly appliedDestructiveMail = new Set<string>();
  private outboxTimer: ReturnType<typeof setTimeout> | undefined;
  private outboxInFlight = false;
  private closed = false;
  private readonly store: StoreDb;
  private readonly mode: "live" | "local-fixtures";
  private readonly dataDir: string;
  private readonly onNotify: () => void;
  private readonly onRefreshEventKit: () => void;

  constructor(args: {
    readonly store: StoreDb;
    readonly mode: "live" | "local-fixtures";
    readonly dataDir: string;
    readonly onNotify: () => void;
    readonly onRefreshEventKit: () => void;
  }) {
    this.store = args.store;
    this.mode = args.mode;
    this.dataDir = args.dataDir;
    this.onNotify = args.onNotify;
    this.onRefreshEventKit = args.onRefreshEventKit;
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
        });
      }
      if (this.store.revision !== before && !this.closed) {
        this.onNotify();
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

  cancelPendingMailWriteback(inboxId: string): boolean {
    const existing = this.pendingMailTimers.get(inboxId);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.pendingMailTimers.delete(inboxId);
      return true;
    }
    if (this.appliedDestructiveMail.delete(inboxId)) {
      return false;
    }
    return true;
  }

  triggerMailWriteback(inboxId: string, action: MailWritebackAction): void {
    if (this.closed || this.mode !== "live" || !this.store.allowWriteback) {
      return;
    }
    const runNow = () => {
      if (this.closed || !this.store.allowWriteback) return;
      if (action === "trash" || action === "archive") {
        this.appliedDestructiveMail.add(inboxId);
      }
      void applyMailTriageWriteback(this.store, {
        mode: this.mode,
        inboxId,
        action,
        runner: this.mailRunner,
      })
        .then((res) => {
          if (!res.ok) this.appliedDestructiveMail.delete(inboxId);
        })
        .catch(() => {
          this.appliedDestructiveMail.delete(inboxId);
        });
    };
    if (action === "trash" || action === "archive") {
      this.appliedDestructiveMail.delete(inboxId);
      this.cancelPendingMailWriteback(inboxId);
      const timer = setTimeout(() => {
        this.pendingMailTimers.delete(inboxId);
        runNow();
      }, DESTRUCTIVE_MAIL_UNDO_DELAY_MS);
      timer.unref();
      this.pendingMailTimers.set(inboxId, timer);
      return;
    }
    runNow();
  }

  triggerCalendarUpsert(eventId: string, isNew: boolean): void {
    if (this.closed || this.mode !== "live" || !this.store.allowWriteback) {
      return;
    }
    void syncCalendarUpsertWriteback(this.store, { mode: this.mode, eventId, isNew })
      .then((res) => {
        if (res.ok && !this.closed) {
          this.onNotify();
          this.onRefreshEventKit();
        }
      })
      .catch(() => undefined);
  }

  triggerCalendarDelete(providerEventId: string | undefined): void {
    if (this.closed || this.mode !== "live" || !this.store.allowWriteback) {
      return;
    }
    void syncCalendarDeleteWriteback(this.store, { mode: this.mode, providerEventId })
      .then((res) => {
        if (res.ok && !this.closed) {
          this.onRefreshEventKit();
        }
      })
      .catch(() => undefined);
  }

  dispose(): void {
    this.closed = true;
    for (const timer of this.pendingMailTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingMailTimers.clear();
    if (this.outboxTimer !== undefined) {
      clearTimeout(this.outboxTimer);
      this.outboxTimer = undefined;
    }
    this.mailRunner.dispose();
  }
}
