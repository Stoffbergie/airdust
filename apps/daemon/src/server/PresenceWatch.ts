// @effect-diagnostics globalTimers:off
import { isMacUntouched, isMacWatchedOrHeard } from "../adapters/macPresence.ts";

const LOOK_WHILE_THERE_MS = 60_000;
/** Who comes back wants to see the news soon. */
const LOOK_WHILE_AWAY_MS = 10_000;

/** Knows whether someone is at this Mac, so that Airdust can rest while nobody is. */
export class PresenceWatch {
  isAway = false;
  private readonly onBack: () => void;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isStopped = false;

  constructor(onBack: () => void) {
    this.onBack = onBack;
  }

  start(): void {
    if (this.isStopped) return;
    const waitMs = this.isAway ? LOOK_WHILE_AWAY_MS : LOOK_WHILE_THERE_MS;
    this.timer = setTimeout(() => void this.look(), waitMs).unref();
  }

  stop(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  private async look(): Promise<void> {
    const wasAway = this.isAway;
    const isUntouched = await isMacUntouched();
    this.isAway = isUntouched && (wasAway || !(await isMacWatchedOrHeard()));
    if (this.isStopped) return;
    if (wasAway && !this.isAway) this.onBack();
    this.start();
  }
}
