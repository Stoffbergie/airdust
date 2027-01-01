// @effect-diagnostics globalTimers:off globalDate:off
import { findChatAppOf } from "../adapters/appModules.ts";
import type { OutboxDeliveryOutcome } from "./outboxPolicy.ts";
import { NEVER_CONNECTED } from "./waitingForNetwork.ts";

const readWaitMs = (until: ReadonlyMap<string, number>, accountId: string): number =>
  (until.get(accountId) ?? 0) - Date.now();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

/** Keeps every account to the pace of its app, and to the time its app asked it to wait. */
export class SendPace {
  /** When the next turn of each account is. */
  private readonly nextTurnAt = new Map<string, number>();
  private readonly heldUntil = new Map<string, number>();
  private isStopped = false;

  stop(): void {
    this.isStopped = true;
  }

  /** Waits until an account may send. Takes no turn. Returns false when Airdust stopped meanwhile. */
  async waitUntilFree(accountId: string): Promise<boolean> {
    while (!this.isStopped) {
      const waitMs = Math.max(
        readWaitMs(this.nextTurnAt, accountId),
        readWaitMs(this.heldUntil, accountId),
      );
      if (waitMs <= 0) return true;
      await sleep(waitMs);
    }
    return false;
  }

  /**
   * Takes the next turn of an account, which nothing else of it gets. Call it right before the
   * request. Returns why nothing may go out now, and then the message goes back to the queue.
   */
  async takeTurn(accountId: string): Promise<OutboxDeliveryOutcome | undefined> {
    while (!this.isStopped) {
      const heldMs = readWaitMs(this.heldUntil, accountId);
      if (heldMs > 0) {
        return { status: "failed", reason: "error:rate_limited", retryAfterMs: heldMs };
      }
      const waitMs = readWaitMs(this.nextTurnAt, accountId);
      if (waitMs <= 0) {
        const gapMs = findChatAppOf(accountId)?.outbox.gapMs ?? 0;
        this.nextTurnAt.set(accountId, Date.now() + gapMs);
        return undefined;
      }
      await sleep(waitMs);
    }
    return { status: "failed", reason: NEVER_CONNECTED };
  }

  /** Has an account send nothing for a while. A longer wait that it already has stays. */
  holdFor(accountId: string, waitMs: number): void {
    const until = Date.now() + waitMs;
    this.heldUntil.set(accountId, Math.max(until, this.heldUntil.get(accountId) ?? 0));
  }
}
