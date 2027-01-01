// @effect-diagnostics globalDate:off globalTimers:off
import { useEffect, useState } from "react";

import {
  callDaemonRpcAtRevision,
  followDaemonRevisions,
  subscribeDaemonEvents,
} from "@airdust/client-runtime/daemonClient";
import type {
  SnapshotRowRun,
  WorkspaceSnapshot,
  WorkspaceSnapshotUpdate,
} from "@airdust/contracts";

import { pruneChatOutboxKeys } from "../modules/chat/messages/chatDelivery.ts";
import { useReturnedNotes } from "../modules/notes/returnedNotes.ts";
import { useAbandonedNotes } from "../modules/notes/useAbandonedNotes.ts";
import { setOfflineState } from "../modules/outbox/networkContext.ts";
import { useNetworkWatch } from "../modules/outbox/useNetworkWatch.ts";
import {
  pruneMailOutboxKeys,
  syncCompletedReminders,
} from "../modules/reminders/reminderDraftKey.ts";
import { keepUnchanged } from "../ui/behaviour/keepUnchanged.ts";
import { describeFailure, type FailureNotice, UNFORESEEN } from "../window/notices.ts";
import { useDockBadge } from "../window/useDockBadge.ts";
import { whileWindowIsUsed } from "../window/whileWindowIsUsed.ts";
import { noteWindowUse } from "./noteWindowUse.ts";

const DISCONNECT_NOTICE_DELAY_MS = 2000;
const LOAD_RETRY_DELAY_MS = 2000;
const CLOCK_RELOAD_MS = 60_000;
const NO_REVISION = -1;
/** What is on screen is read again at each of these marks of the clock, when most events end. */
const READ_ALL_EVERY_MS = 5 * 60_000;

/** A snapshot with the tags the daemon knows its parts by. */
interface HeldSnapshot {
  readonly snapshot: WorkspaceSnapshot;
  readonly tags: WorkspaceSnapshotUpdate["tags"];
  /** Up to which change of the daemon it goes. */
  readonly revision: number;
}

interface LoadedSnapshot {
  readonly snapshot: WorkspaceSnapshot | null;
  readonly revision: number;
  /** Goes up when everything else on screen has to be read again too. */
  readonly loadCount: number;
  /** The mark of the clock when that last went up. */
  readonly countedAtMark: number;
}

const NOTHING_LOADED: LoadedSnapshot = {
  snapshot: null,
  revision: NO_REVISION,
  loadCount: 0,
  countedAtMark: 0,
};

/** What differs in each snapshot, or says only what the daemon is doing. */
const NOT_ABOUT_CONTENT = new Set(["nowMs", "network"]);

/** Whether only the time went on, and nothing ended, began or ran out meanwhile. */
function isSameContent(before: WorkspaceSnapshot | null, now: WorkspaceSnapshot): boolean {
  if (before === null) return false;
  const names = Object.keys({ ...before, ...now }) as Array<keyof WorkspaceSnapshot>;
  return names.every((name) => NOT_ABOUT_CONTENT.has(name) || before[name] === now[name]);
}

/** Takes a snapshot, which says nothing about the rest when only the time in it is new. */
function takeSnapshot(
  before: LoadedSnapshot,
  { snapshot, revision }: HeldSnapshot,
  nowMs: number,
): LoadedSnapshot {
  const mark = Math.floor(nowMs / READ_ALL_EVERY_MS);
  const isNothingNew = before.revision === revision && before.countedAtMark === mark;
  if (isNothingNew && isSameContent(before.snapshot, snapshot)) return { ...before, snapshot };
  return { snapshot, revision, loadCount: before.loadCount + 1, countedAtMark: mark };
}

interface RevisionLoaderOptions {
  readonly load: () => Promise<HeldSnapshot>;
  readonly onLoaded: (held: HeldSnapshot) => void;
  readonly onFailed: (error: unknown) => void;
}

function createWaitingList() {
  let waiting: Array<() => void> = [];
  return {
    wait: () => new Promise<void>((resolve) => waiting.push(resolve)),
    release: () => {
      for (const resolve of waiting) resolve();
      waiting = [];
    },
  };
}

/** Loads until the held data is at least as new as every revision the daemon has reported. */
function createRevisionLoader({ load, onLoaded, onFailed }: RevisionLoaderOptions) {
  let generation = 0;
  let heldRevision = NO_REVISION;
  let wantedRevision = NO_REVISION;
  let running: Promise<void> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let isRetry = false;
  const waitingForCurrent = createWaitingList();

  const isBehind = () => heldRevision < wantedRevision;
  const loadOnce = async (startedIn: number): Promise<boolean> => {
    const wantedAtStart = wantedRevision;
    try {
      const held = await load();
      if (generation !== startedIn) return false;
      isRetry = false;
      heldRevision = held.revision;
      const daemonRestarted = heldRevision < wantedAtStart;
      if (daemonRestarted) wantedRevision = heldRevision;
      onLoaded(held);
      if (!isBehind()) waitingForCurrent.release();
      return true;
    } catch (err) {
      if (generation !== startedIn) return false;
      if (isRetry) onFailed(err);
      isRetry = true;
      retryTimer = setTimeout(start, LOAD_RETRY_DELAY_MS);
      return false;
    }
  };
  const catchUp = async (startedIn: number) => {
    let loaded = true;
    while (loaded && isBehind()) loaded = await loadOnce(startedIn);
    if (generation === startedIn) running = null;
  };
  const start = () => {
    if (running !== null || !isBehind()) return;
    clearTimeout(retryTimer);
    running = catchUp(generation);
  };
  const abandonLoads = () => {
    generation += 1;
    running = null;
    clearTimeout(retryTimer);
  };
  return {
    noteRevision: (revision: number) => {
      wantedRevision = Math.max(wantedRevision, revision);
      start();
    },
    startOver: () => {
      abandonLoads();
      heldRevision = NO_REVISION;
      wantedRevision = 0;
      start();
    },
    abandonLoads,
    settled: () => running ?? Promise.resolve(),
    /** Resolves once everything the daemon has reported is held, however often a load fails. */
    whenCurrent: () => (isBehind() ? waitingForCurrent.wait() : Promise.resolve()),
  };
}

/** Puts a list together from the rows that are held and the ones that came. */
function joinRowRuns(held: unknown, runs: ReadonlyArray<SnapshotRowRun>): ReadonlyArray<unknown> {
  const heldRows = held as ReadonlyArray<unknown>;
  return runs.flatMap((run) =>
    "rows" in run ? run.rows : heldRows.slice(run.heldFrom, run.heldTo),
  );
}

/** Asks only for the parts that differ from what is held, and fills in the rest from there. */
async function loadSnapshot(before: HeldSnapshot | null) {
  const { result, revision } = await callDaemonRpcAtRevision("workspace.snapshot", {
    heldTags: before?.tags ?? {},
    canTakeRows: true,
  });
  const { tags, changed, changedRows } = result as WorkspaceSnapshotUpdate;
  const heldParts = Object.entries(before?.snapshot ?? {})
    .filter(([name]) => name in tags && !(name in changed))
    .map(([name, part]) => {
      const runs = changedRows[name];
      return [name, runs === undefined ? part : joinRowRuns(part, runs)];
    });
  const complete = { ...Object.fromEntries(heldParts), ...changed } as WorkspaceSnapshot;
  return { tags, snapshot: keepUnchanged(before?.snapshot, complete), revision };
}

function createSnapshotLoader(options: {
  readonly onLoaded: (held: HeldSnapshot) => void;
  readonly onFailed: (error: unknown) => void;
}) {
  let latest: HeldSnapshot | null = null;
  return createRevisionLoader({
    load: () => loadSnapshot(latest),
    onLoaded: (held) => {
      latest = held;
      options.onLoaded(held);
    },
    onFailed: options.onFailed,
  });
}

function useSnapshotLoader() {
  const [loaded, setLoaded] = useState(NOTHING_LOADED);
  const [loadError, setLoadError] = useState<FailureNotice | null>(null);
  const [loader] = useState(() =>
    createSnapshotLoader({
      onLoaded: (held) => {
        setOfflineState(held.snapshot.network?.state === "offline");
        setLoaded((before) => takeSnapshot(before, held, Date.now()));
        setLoadError(null);
      },
      onFailed: (err) => {
        setLoaded((before) => ({ ...before, revision: NO_REVISION }));
        setLoadError(
          describeFailure(err, UNFORESEEN, "Airdust could not load or refresh the workspace."),
        );
      },
    }),
  );
  return { ...loaded, loadError, loader };
}

function useConnectionLost(connected: boolean): boolean {
  const [connectionLost, setConnectionLost] = useState(false);
  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(() => setConnectionLost(true), DISCONNECT_NOTICE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setConnectionLost(false);
    };
  }, [connected]);
  return connectionLost;
}

/**
 * Holds the latest workspace snapshot, reloading whenever the daemon connects or changes, and once
 * a minute so that dates and times on screen keep up with the clock. A hidden window lets go of the
 * daemon, which then has less to do, and reloads when it is back.
 */
export function useDaemonSnapshot() {
  const { snapshot, loadCount, loadError, loader } = useSnapshotLoader();
  useNetworkWatch();
  useEffect(() => whileWindowIsUsed(noteWindowUse), []);
  const [connected, setConnected] = useState(true);
  const connectionLost = useConnectionLost(connected);

  useEffect(() => {
    const unfollowRevisions = followDaemonRevisions(loader.noteRevision);
    const unsubscribe = whileWindowIsUsed(() => {
      let streamOpen = false;
      loader.startOver();
      return subscribeDaemonEvents((isConnected) => {
        const streamLost = streamOpen && !isConnected;
        if (streamLost) loader.startOver();
        streamOpen = isConnected;
        setConnected(isConnected);
      });
    });
    return () => {
      unsubscribe();
      unfollowRevisions();
      loader.abandonLoads();
    };
  }, [loader]);

  useEffect(() => {
    const clock = setInterval(() => {
      if (document.visibilityState === "visible") loader.startOver();
    }, CLOCK_RELOAD_MS);
    return () => clearInterval(clock);
  }, [loader]);

  useAbandonedNotes(connected && snapshot !== null);
  useReturnedNotes(snapshot?.notes);
  useDockBadge(snapshot);

  useEffect(() => {
    if (snapshot === null) return;
    syncCompletedReminders(snapshot.reminders);
    const liveOutboxIds = new Set([
      ...snapshot.outbox.map(({ id }) => id),
      ...(snapshot.unsentMail ?? []).map(({ id }) => id),
      ...(snapshot.outboxItems ?? []).map(({ id }) => id),
    ]);
    pruneMailOutboxKeys(liveOutboxIds);
    pruneChatOutboxKeys(liveOutboxIds);
  }, [snapshot]);

  return {
    snapshot,
    revision: loadCount,
    connectionLost,
    loadError,
    refreshSnapshot: loader.settled,
    reloadSnapshot: () => {
      loader.startOver();
      return loader.whenCurrent();
    },
    whenSnapshotCurrent: loader.whenCurrent,
  };
}
