import { useCallback, useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { KeepRange, KeptDataView } from "@airdust/contracts";

import { SegmentedTabs } from "../../ui/controls/segmented-tabs.tsx";
import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import { SettingsPageFrame } from "../../ui/settings-page-frame.tsx";
import { showFailure } from "../../window/notices.ts";

const POST_TRIM_REFRESH_MS = 1000;

const RANGE_OPTIONS: ReadonlyArray<{ readonly value: KeepRange; readonly label: string }> = [
  { value: "month", label: "1 month" },
  { value: "quarter", label: "3 months" },
  { value: "year", label: "1 year" },
  { value: "everything", label: "Everything" },
];

function formatStorageSize(bytes: number): string {
  if (bytes <= 0) return "0 B";
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${String(Math.round(bytes / (1024 * 1024)))} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatMailNote(mailBytes: number | null | undefined): string | undefined {
  if (mailBytes === undefined) return undefined;
  if (mailBytes === null) return "Needs Full Disk Access";
  return formatStorageSize(mailBytes);
}

function useRevisionRefresh(
  revision: number,
  watchTrim: boolean,
  busy: boolean,
  refresh: () => void,
): void {
  const lastRevisionRef = useRef(revision);
  useEffect(() => {
    if (!watchTrim) {
      lastRevisionRef.current = revision;
      return;
    }
    if (busy || revision === lastRevisionRef.current) return;
    const timer = window.setTimeout(() => {
      lastRevisionRef.current = revision;
      refresh();
    }, POST_TRIM_REFRESH_MS);
    return () => window.clearTimeout(timer);
  }, [busy, refresh, revision, watchTrim]);
}

function shouldWatchTrim(view: KeptDataView): boolean {
  const trimmingChats = !(view.range === "everything" && view.keepChats) && view.chatBytes > 0;
  const clearingFiles = !view.keepFiles && view.fileBytes > 0;
  return trimmingChats || clearingFiles;
}

interface KeptDataSetters {
  readonly mountedRef: { readonly current: boolean };
  readonly requestIdRef: { current: number };
  readonly shownRef: { readonly current: { revision: number; isWatchingTrim: boolean } };
  readonly setKept: (view: KeptDataView) => void;
  readonly setLoadFailed: (failed: boolean) => void;
  readonly setBusy: (busy: boolean) => void;
  readonly setRunningReads: (count: (running: number) => number) => void;
  readonly isWatchingTrim: boolean;
  readonly onWatchTrimChange: (watching: boolean) => void;
}

function isTrimChangeRpc(rpc: {
  readonly method: string;
  readonly params: Record<string, unknown>;
}): boolean {
  if (rpc.method === "keptData.setRange" || rpc.method === "keptData.setKeepChats") return true;
  return rpc.method === "keptData.setKeepFiles" && rpc.params["keepFiles"] === false;
}

async function commitKeptDataUpdate(
  rpc: {
    readonly method: string;
    readonly params: Record<string, unknown>;
    readonly fallback: string;
  },
  state: Omit<KeptDataSetters, "setRunningReads" | "shownRef">,
): Promise<void> {
  const reqId = ++state.requestIdRef.current;
  const isTrimChange = isTrimChangeRpc(rpc);
  const wasWatching = state.isWatchingTrim;
  const isLatest = () => state.mountedRef.current && state.requestIdRef.current === reqId;
  if (isTrimChange) state.onWatchTrimChange(true);
  state.setBusy(true);
  try {
    const updated = await callDaemonRpc<KeptDataView>(rpc.method, rpc.params);
    if (isLatest()) {
      if (isTrimChange) state.onWatchTrimChange(shouldWatchTrim(updated));
      state.setKept(updated);
      state.setLoadFailed(false);
    }
  } catch (err) {
    if (isTrimChange && isLatest()) state.onWatchTrimChange(wasWatching);
    showFailure(err, rpc.fallback);
  } finally {
    if (state.mountedRef.current) state.setBusy(false);
  }
}

function fetchKeptSizes(
  state: Omit<KeptDataSetters, "setBusy" | "isWatchingTrim">,
  onDone?: () => void,
): void {
  const reqId = ++state.requestIdRef.current;
  const isLatest = () => state.mountedRef.current && state.requestIdRef.current === reqId;
  const startRevision = state.shownRef.current.revision;
  state.setRunningReads((running) => running + 1);
  void callDaemonRpc<KeptDataView>("keptData.get")
    .then((view) => {
      if (!isLatest()) return;
      const watching = shouldWatchTrim(view);
      if (!view.keepFiles && view.fileBytes > 0) {
        state.onWatchTrimChange(true);
      } else if (!watching) {
        state.onWatchTrimChange(false);
      }
      state.setKept(view);
      state.setLoadFailed(false);
      const { isWatchingTrim, revision } = state.shownRef.current;
      if (watching && !isWatchingTrim && revision !== startRevision) {
        window.setTimeout(() => {
          if (isLatest()) fetchKeptSizes(state);
        }, POST_TRIM_REFRESH_MS);
      }
    })
    .catch(() => {
      if (isLatest()) state.setLoadFailed(true);
    })
    .finally(() => {
      state.setRunningReads((running) => running - 1);
      if (state.mountedRef.current) onDone?.();
    });
}

function useLatestRef<T>(value: T): { readonly current: T } {
  const latestRef = useRef(value);
  useEffect(() => {
    latestRef.current = value;
  }, [value]);
  return latestRef;
}

function useKeptDataState(options: {
  readonly revision: number;
  readonly isWatchingTrim: boolean;
  readonly onWatchTrimChange: (watching: boolean) => void;
}) {
  const { revision, isWatchingTrim, onWatchTrimChange } = options;
  const [kept, setKept] = useState<KeptDataView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [runningReads, setRunningReads] = useState(0);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const shownRef = useLatestRef({ revision, isWatchingTrim });

  const loadSizes = useCallback(
    (onDone?: () => void) =>
      fetchKeptSizes(
        {
          mountedRef,
          requestIdRef,
          shownRef,
          setKept,
          setLoadFailed,
          setRunningReads,
          onWatchTrimChange,
        },
        onDone,
      ),
    [onWatchTrimChange, shownRef],
  );

  useEffect(() => {
    mountedRef.current = true;
    loadSizes();
    return () => {
      mountedRef.current = false;
    };
  }, [loadSizes]);

  useRevisionRefresh(revision, isWatchingTrim, busy || runningReads > 0, loadSizes);

  const retry = () => {
    setRetrying(true);
    loadSizes(() => setRetrying(false));
  };

  const runUpdate = (method: string, params: Record<string, unknown>, fallback: string) =>
    commitKeptDataUpdate(
      { method, params, fallback },
      {
        mountedRef,
        requestIdRef,
        setKept,
        setLoadFailed,
        setBusy,
        isWatchingTrim,
        onWatchTrimChange,
      },
    );

  return { kept, loadFailed, retrying, busy, retry, runUpdate };
}

interface SettingsOfflinePageProps {
  readonly isStayingOffline: boolean;
  readonly revision: number;
  readonly isWatchingTrim: boolean;
  readonly onWatchTrimChange: (watching: boolean) => void;
  readonly onStayOffline: (next: boolean) => Promise<unknown>;
}

/** Working without internet, and what is kept on this Mac for it with its size. */
export function SettingsOfflinePage(props: SettingsOfflinePageProps) {
  const { isStayingOffline, revision, isWatchingTrim, onWatchTrimChange, onStayOffline } = props;
  const { kept, loadFailed, retrying, busy, retry, runUpdate } = useKeptDataState({
    revision,
    isWatchingTrim,
    onWatchTrimChange,
  });
  const range: KeepRange = kept?.range ?? "everything";
  const controlsDisabled = busy || kept === null;

  return (
    <SettingsPageFrame title="Offline">
      <SettingGroup>
        <SettingRow
          name="Work offline"
          detail="Chats stop syncing and nothing is sent until you turn this off"
        >
          <ToggleSwitch
            checked={isStayingOffline}
            label="Work offline"
            onChange={(next) => void onStayOffline(next)}
          />
        </SettingRow>
      </SettingGroup>
      <SettingGroup heading="Kept on this Mac" note="So you can read it without internet.">
        {loadFailed && kept === null && (
          <SettingRow name="Storage">
            <div className="flex items-center gap-2.5">
              <span className="text-[12.5px] text-ink-muted">Could not check offline storage</span>
              <button
                type="button"
                disabled={retrying}
                onClick={retry}
                className="cursor-pointer rounded-[6px] bg-soft px-2 py-1 text-[12px] font-semibold text-ink transition-colors hover:bg-soft-strong disabled:cursor-default disabled:opacity-50"
              >
                {retrying ? "Trying…" : "Try again"}
              </button>
            </div>
          </SettingRow>
        )}
        <SettingRow name="How far back">
          <div className={controlsDisabled ? "pointer-events-none opacity-50" : undefined}>
            <SegmentedTabs
              ariaLabel="How far back"
              value={range}
              options={RANGE_OPTIONS}
              onChange={(next) => {
                if (controlsDisabled) return;
                void runUpdate(
                  "keptData.setRange",
                  { range: next },
                  "Could not change how far back to keep",
                );
              }}
            />
          </div>
        </SettingRow>
        <SettingRow name="Mail" detail={formatMailNote(kept?.mailBytes)}>
          <span className="text-[12.5px] text-ink-muted">Kept by Apple Mail</span>
        </SettingRow>
        <SettingRow
          name="Chats"
          detail={kept === null ? undefined : formatStorageSize(kept.chatBytes)}
        >
          <ToggleSwitch
            checked={kept?.keepChats ?? true}
            disabled={controlsDisabled}
            label="Chats"
            onChange={(next) =>
              void runUpdate(
                "keptData.setKeepChats",
                { keepChats: next },
                "Could not update chat storage",
              )
            }
          />
        </SettingRow>
        <SettingRow
          name="Files"
          detail={kept === null ? undefined : formatStorageSize(kept.fileBytes)}
        >
          <ToggleSwitch
            checked={kept?.keepFiles ?? true}
            disabled={controlsDisabled}
            label="Files"
            onChange={(next) =>
              void runUpdate(
                "keptData.setKeepFiles",
                { keepFiles: next },
                "Could not update cached files",
              )
            }
          />
        </SettingRow>
      </SettingGroup>
    </SettingsPageFrame>
  );
}
