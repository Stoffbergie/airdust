// @effect-diagnostics globalDate:off globalTimers:off
import type { IncomingCallView } from "@airdust/contracts";
import { writeCallLink, writeItemLink } from "@airdust/shared/itemLink";

import { changeMacNotes } from "../adapters/macNotes.ts";
import type { MacNote } from "../adapters/macNotifier.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import {
  listIncomingCalls,
  listMissedCalls,
  MISSED_FOR_MS,
  silenceCall,
  wasSilenced,
} from "../store/incomingCalls.ts";
import { loadKept, saveKept } from "../store/NotificationState.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const KEPT_ID = "told_calls";
const KINDS = { slack: "Slack huddle", teams: "Teams call" } as const;

/** Kept across restarts, so that no call keeps ringing in macOS and none is told twice. */
interface ToldCalls {
  readonly ringing: ReadonlyArray<IncomingCallView>;
  readonly missed: ReadonlyArray<IncomingCallView>;
  /** Until when each call rang that was told, also of those that were answered or declined. */
  readonly told: Readonly<Record<string, number>>;
}

function describeCall({ id, source, channelId, callerName }: IncomingCallView): MacNote {
  return {
    id,
    title: `${callerName} is calling`,
    subtitle: KINDS[source],
    link: writeItemLink({ source, channelId }),
    actions: "call",
    answerLink: writeCallLink(id),
  };
}

function describeMissedCall({ id, source, channelId, callerName }: IncomingCallView): MacNote {
  return {
    id,
    title: `Missed call from ${callerName}`,
    subtitle: KINDS[source],
    link: writeItemLink({ source, channelId }),
  };
}

function has(calls: ReadonlyArray<IncomingCallView>, { id }: IncomingCallView): boolean {
  return calls.some((call) => call.id === id);
}

/** Has macOS show who is calling, and which calls were missed. */
export class CallNotifier {
  private readonly store: StoreDb;
  private readonly onSinceMs: () => number | undefined;
  private kept: ToldCalls;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: {
    readonly store: StoreDb;
    /** When notifications were turned on, if they are. */
    readonly onSinceMs: () => number | undefined;
  }) {
    this.store = options.store;
    this.onSinceMs = options.onSinceMs;
    this.kept = loadKept(options.store, KEPT_ID, { ringing: [], missed: [], told: {} });
    for (const id of Object.keys(this.kept.told)) {
      if (this.find(id) === undefined) silenceCall(id);
    }
  }

  /** Finds a call that macOS shows, also when no chat was read yet since a restart. */
  find(id: string): IncomingCallView | undefined {
    return [...this.kept.ringing, ...this.kept.missed].find((call) => call.id === id);
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  /** Looks who is calling now, and once more when the first of them stops ringing. */
  noteChange(): void {
    clearTimeout(this.timer);
    try {
      this.look();
      this.waitForNextEnd();
    } catch (err) {
      reportSyncError("call notifications", err);
    }
  }

  private waitForNextEnd(): void {
    if (this.kept.ringing.length === 0) return;
    const nextEndMs = Math.min(...this.kept.ringing.map(({ ringsUntil }) => ringsUntil));
    this.timer = setTimeout(() => this.noteChange(), Math.max(0, nextEndMs - Date.now()));
  }

  private look(): void {
    const nowMs = Date.now();
    const { missed: missedBefore, told } = this.kept;
    const sinceMs = this.onSinceMs();
    if (sinceMs === undefined) {
      const removed = [...this.kept.ringing, ...missedBefore];
      this.change({ post: [], removed, ringing: [], missed: [] });
      return;
    }
    const calls = listIncomingCalls(this.store.db, nowMs);
    const ringing = this.kept.ringing.map((call) => calls.find(({ id }) => id === call.id) ?? call);
    this.kept = { ...this.kept, ringing };
    const isNew = (call: IncomingCallView) =>
      !has(ringing, call) && call.ringsUntil > (told[call.id] ?? 0);
    const missed = listMissedCalls(this.store.db, nowMs);
    const started = calls.filter(isNew);
    const neverRang = missed.filter((call) => isNew(call) && call.ringsUntil > sinceMs);
    const answered = [...ringing, ...missedBefore].filter(({ id }) => wasSilenced(id));
    const unanswered = ringing.filter(
      (call) => !has(answered, call) && (call.ringsUntil <= nowMs || has(missed, call)),
    );
    const over = [...answered, ...unanswered];
    const noLongerMissed = [...answered, ...started];
    this.change({
      post: [
        ...started.map(describeCall),
        ...neverRang.map(describeMissedCall),
        ...unanswered.map((call) => ({ ...describeMissedCall(call), isQuiet: true })),
      ],
      removed: answered,
      ringing: [...ringing, ...started].filter((call) => !has(over, call)),
      missed: [
        ...missedBefore.filter((call) => !has(noLongerMissed, call)),
        ...neverRang,
        ...unanswered,
      ],
    });
  }

  private change(changes: {
    readonly post: ReadonlyArray<MacNote>;
    readonly removed: ReadonlyArray<IncomingCallView>;
    readonly ringing: ReadonlyArray<IncomingCallView>;
    readonly missed: ReadonlyArray<IncomingCallView>;
  }): void {
    const { post, removed, ringing, missed } = changes;
    if (post.length === 0 && removed.length === 0) return;
    const oldestMs = Date.now() - MISSED_FOR_MS;
    const removedIds = removed.map(({ id }) => id);
    const canComeAgain = Object.entries(this.kept.told).filter(
      ([id, until]) => until > oldestMs && !removedIds.includes(id),
    );
    const answered = removed.filter(({ id }) => wasSilenced(id));
    const nowTold = [...answered, ...missed, ...ringing];
    this.kept = {
      ringing,
      missed: missed.filter(({ ringsUntil }) => ringsUntil > oldestMs),
      told: Object.fromEntries([
        ...canComeAgain,
        ...nowTold.map(({ id, ringsUntil }) => [id, ringsUntil] as const),
      ]),
    };
    saveKept(this.store, KEPT_ID, this.kept);
    changeMacNotes({ post, remove: removedIds });
  }
}
