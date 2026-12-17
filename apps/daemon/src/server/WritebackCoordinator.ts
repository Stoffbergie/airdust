// @effect-diagnostics globalTimers:off
import {
  syncCalendarDeleteWriteback,
  syncCalendarUpsertWriteback,
} from "../adapters/calendar/calendarWriteback.ts";
import type { EventKitWriteResult } from "../adapters/calendar/eventKitBridge.ts";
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
  private readonly eventIdAliases = new Map<string, string>();
  private readonly eventProviderIds = new Map<string, string>();
  private calendarWriteChain: Promise<void> = Promise.resolve();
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

  resolveCalendarEventId(eventId: string): string {
    let cur = eventId;
    const seen = new Set<string>();
    while (!seen.has(cur)) {
      seen.add(cur);
      const next = this.eventIdAliases.get(cur);
      if (next === undefined) break;
      cur = next;
    }
    return cur;
  }

  private enqueueCalendarWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.calendarWriteChain.then(task, task);
    this.calendarWriteChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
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
    const isDestructive = action === "trash" || action === "archive";
    const runNow = () => {
      if (this.closed || !this.store.allowWriteback) return;
      if (isDestructive) {
        this.appliedDestructiveMail.add(inboxId);
      }
      void applyMailTriageWriteback(this.store, {
        mode: this.mode,
        inboxId,
        action,
        runner: this.mailRunner,
      })
        .then((res) => {
          if (isDestructive && !res.ok && res.applied === 0) {
            this.appliedDestructiveMail.delete(inboxId);
          }
        })
        .catch(() => {
          if (isDestructive) this.appliedDestructiveMail.delete(inboxId);
        });
    };
    if (isDestructive) {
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

  runCalendarUpsert(eventId: string, isNew: boolean): Promise<EventKitWriteResult | undefined> {
    if (this.closed || this.mode !== "live" || !this.store.allowWriteback) {
      return Promise.resolve(undefined);
    }
    return this.enqueueCalendarWrite(async () => {
      if (this.closed || !this.store.allowWriteback) return undefined;
      const resolvedId = this.resolveCalendarEventId(eventId);
      const effectiveIsNew = isNew && !this.eventProviderIds.has(resolvedId);
      let res: EventKitWriteResult;
      try {
        res = await syncCalendarUpsertWriteback(this.store, {
          mode: this.mode,
          eventId: resolvedId,
          isNew: effectiveIsNew,
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "writeback_failed" };
      }
      if (res.ok && res.providerEventId !== undefined) {
        const nextId =
          res.occurrenceKey !== undefined
            ? `ek-${res.providerEventId}-${res.occurrenceKey}`
            : resolvedId;
        if (nextId !== resolvedId) {
          this.eventIdAliases.delete(nextId);
          this.eventIdAliases.set(resolvedId, nextId);
        }
        this.eventProviderIds.set(eventId, res.providerEventId);
        this.eventProviderIds.set(resolvedId, res.providerEventId);
        this.eventProviderIds.set(nextId, res.providerEventId);
        if (!this.closed) {
          this.onNotify();
          this.onRefreshEventKit();
        }
      }
      return res;
    });
  }

  runCalendarDelete(
    eventId: string,
    providerEventId: string | undefined,
  ): Promise<EventKitWriteResult | undefined> {
    if (this.closed || this.mode !== "live" || !this.store.allowWriteback) {
      return Promise.resolve(undefined);
    }
    return this.enqueueCalendarWrite(async () => {
      if (this.closed || !this.store.allowWriteback) return undefined;
      const resolvedId = this.resolveCalendarEventId(eventId);
      const nativeId =
        this.eventProviderIds.get(resolvedId) ??
        this.eventProviderIds.get(eventId) ??
        providerEventId;
      let res: EventKitWriteResult;
      try {
        res = await syncCalendarDeleteWriteback(this.store, {
          mode: this.mode,
          providerEventId: nativeId,
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "writeback_failed" };
      }
      if (res.ok && !this.closed) {
        this.onRefreshEventKit();
      }
      return res;
    });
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
