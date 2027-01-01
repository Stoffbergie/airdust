// @effect-diagnostics globalDate:off
import type { StoreDb } from "../../store/StoreDb.ts";
import { removeCancelledEvents } from "./calendar/makeCalendarEvent.ts";
import { dispatchPendingOutbox, type OutboxDispatchOptions } from "./outboxDispatcher.ts";
import type { OutboxLane } from "./outboxLanes.ts";
import { SendPace } from "./SendPace.ts";
import { listDueLanes } from "./sendTimes.ts";

interface LaneState {
  isBusy: boolean;
  isAskedAgain: boolean;
}

interface OutboxQueuesOptions {
  readonly store: StoreDb;
  /** What the messages are sent with. */
  readonly readTools: () => Omit<OutboxDispatchOptions, "lane" | "pace" | "onSettled">;
  /** Told when the store changed since the given revision. */
  readonly onProgress: (revisionBefore: number) => void;
  readonly onLaneDone: () => void;
}

function noteFailure(err: unknown): void {
  process.stderr.write(`[airdustd] could not send what is queued: ${String(err)}\n`);
}

/**
 * Sends what is queued for every app at the same time. In the queue of an app each account goes on
 * by itself, with its files next to its other messages, so a slow one holds up no other.
 */
export class OutboxQueues {
  private readonly options: OutboxQueuesOptions;
  private readonly lanes = new Map<string, LaneState>();
  private readonly pace = new SendPace();
  private isTidyingCalendar = false;
  private isStopped = false;

  constructor(options: OutboxQueuesOptions) {
    this.options = options;
  }

  stop(): void {
    this.isStopped = true;
    this.pace.stop();
  }

  /** Sends what is due. A lane that is still sending looks once more when it is done. */
  async run(): Promise<void> {
    const { store } = this.options;
    if (this.isStopped || !store.allowSend) return;
    try {
      const lanes = listDueLanes(store, Date.now());
      await Promise.all([...lanes.map((lane) => this.runLane(lane)), this.tidyCalendar()]);
    } catch (err) {
      noteFailure(err);
    }
  }

  private findState({ accountId, hasFiles }: OutboxLane): LaneState {
    const name = `${accountId}|${hasFiles ? "files" : "messages"}`;
    const known = this.lanes.get(name);
    if (known !== undefined) return known;
    const state = { isBusy: false, isAskedAgain: false };
    this.lanes.set(name, state);
    return state;
  }

  private async runLane(lane: OutboxLane): Promise<void> {
    const state = this.findState(lane);
    if (state.isBusy) {
      state.isAskedAgain = true;
      return;
    }
    state.isBusy = true;
    try {
      do {
        state.isAskedAgain = false;
        const hasMore = await this.sendLane(lane);
        state.isAskedAgain ||= hasMore;
      } while (state.isAskedAgain && !this.isStopped);
    } catch (err) {
      noteFailure(err);
    } finally {
      state.isBusy = false;
      this.options.onLaneDone();
    }
  }

  /** Sends what is due in one lane, and says whether more can go out at once. */
  private async sendLane(lane: OutboxLane): Promise<boolean> {
    const { store, readTools, onProgress } = this.options;
    let reported = store.revision;
    const tell = () => {
      onProgress(reported);
      reported = store.revision;
    };
    const { hasMore } = await dispatchPendingOutbox(store, {
      ...readTools(),
      lane,
      pace: this.pace,
      onSettled: () => {
        tell();
        void this.run();
      },
    });
    tell();
    return hasMore;
  }

  private async tidyCalendar(): Promise<void> {
    const { store, readTools, onProgress } = this.options;
    if (this.isTidyingCalendar) return;
    this.isTidyingCalendar = true;
    const { revision } = store;
    try {
      await removeCancelledEvents(store, readTools().calendar);
      onProgress(revision);
    } finally {
      this.isTidyingCalendar = false;
    }
  }
}
