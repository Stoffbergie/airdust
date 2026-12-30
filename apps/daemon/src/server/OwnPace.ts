// @effect-diagnostics globalTimers:off
import { setBackgroundPace } from "../adapters/macApp.ts";

/** When macOS did not change the pace, it is asked again. */
const TRY_AGAIN_MS = 5000;
/** Long enough for a window that opens Airdust to be there before the daemon slows down. */
const FIRST_WINDOW_WITHIN_MS = 60_000;

/**
 * Lets the daemon itself work on the efficiency cores while nobody uses a window, which takes about
 * a tenth of the energy, and on all cores as soon as someone does.
 */
class OwnPace {
  private hasWindow = false;
  private isUsed = false;
  private isBackground = false;
  private change: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;

  start(): void {
    this.followIn(FIRST_WINDOW_WITHIN_MS);
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  /** A window that was just opened or came back is about to be used. */
  noteWindows(hasWindow: boolean): void {
    this.hasWindow = hasWindow;
    this.isUsed = hasWindow;
    this.follow();
  }

  /** Takes over from a window whether someone touched it lately. */
  noteUse(isUsed: boolean): void {
    this.isUsed = isUsed;
    this.follow();
  }

  private followIn(waitMs: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.follow(), waitMs).unref();
  }

  private follow(): void {
    this.change = this.change.then(async () => this.setPace(!(this.hasWindow && this.isUsed)));
  }

  private async setPace(isBackground: boolean): Promise<void> {
    if (process.platform !== "darwin" || isBackground === this.isBackground) return;
    const hasChanged = await setBackgroundPace(process.pid, isBackground);
    if (hasChanged) this.isBackground = isBackground;
    else this.followIn(TRY_AGAIN_MS);
  }
}

/** The pace of this process. */
export const ownPace = new OwnPace();
