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
  wasSilenced,
} from "../store/incomingCalls.ts";
import { loadKept, saveKept } from "../store/NotificationState.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const KEPT_ID = "call_notifications";
const KINDS = { slack: "Slack huddle", teams: "Teams call" } as const;

/** Kept across restarts, so that no call keeps ringing in macOS and none is told twice. */
interface ToldCalls {
  readonly ringing: ReadonlyArray<IncomingCallView>;
  /** Until when each call rang that was told, ringing or missed. */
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
    this.kept = loadKept(options.store, KEPT_ID, { ringing: [], told: {} });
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
    const { ringing: before, told } = this.kept;
    const sinceMs = this.onSinceMs();
    if (sinceMs === undefined) {
      this.change({ post: [], over: before, removed: before, added: [] });
      return;
    }
    const calls = listIncomingCalls(this.store.db, nowMs);
    const ringing = before.map((call) => calls.find(({ id }) => id === call.id) ?? call);
    this.kept = { ringing, told };
    const isNew = (call: IncomingCallView) =>
      !has(ringing, call) && call.ringsUntil > (told[call.id] ?? 0);
    const missed = listMissedCalls(this.store.db, nowMs);
    const started = calls.filter(isNew);
    const neverRang = missed.filter((call) => isNew(call) && call.ringsUntil > sinceMs);
    const answered = ringing.filter(({ id }) => wasSilenced(id));
    const unanswered = ringing.filter(
      (call) => !answered.includes(call) && (call.ringsUntil <= nowMs || has(missed, call)),
    );
    this.change({
      post: [
        ...started.map(describeCall),
        ...neverRang.map(describeMissedCall),
        ...unanswered.map((call) => ({ ...describeMissedCall(call), isQuiet: true })),
      ],
      over: [...answered, ...unanswered, ...neverRang],
      removed: answered,
      added: started,
    });
  }

  private change(changes: {
    readonly post: ReadonlyArray<MacNote>;
    readonly removed: ReadonlyArray<IncomingCallView>;
    readonly added: ReadonlyArray<IncomingCallView>;
    readonly over: ReadonlyArray<IncomingCallView>;
  }): void {
    const { post, removed, added, over } = changes;
    if (post.length === 0 && removed.length === 0) return;
    const { ringing, told } = this.kept;
    const oldestMs = Date.now() - MISSED_FOR_MS;
    const canComeAgain = Object.entries(told).filter(([, rangUntil]) => rangUntil > oldestMs);
    const nowTold = [...added, ...over].map(({ id, ringsUntil }) => [id, ringsUntil] as const);
    this.kept = {
      ringing: [...ringing, ...added].filter((call) => !has(over, call)),
      told: Object.fromEntries([...canComeAgain, ...nowTold]),
    };
    saveKept(this.store, KEPT_ID, this.kept);
    changeMacNotes({ post, remove: removed.map(({ id }) => id) });
  }
}
