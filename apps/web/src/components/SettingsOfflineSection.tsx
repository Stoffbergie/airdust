import { FileText } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { KeepRange, KeptDataView } from "@airdust/contracts";

import { toastRpcError } from "../lib/workspaceActionHelpers.ts";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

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

function useKeptDataState(revision: number) {
  const [kept, setKept] = useState<KeptDataView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [watchTrim, setWatchTrim] = useState(false);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  const loadSizes = useCallback((onDone?: () => void) => {
    const reqId = requestIdRef.current + 1;
    requestIdRef.current = reqId;
    void callDaemonRpc<KeptDataView>("keptData.get")
      .then((view) => {
        if (!mountedRef.current || requestIdRef.current !== reqId) return;
        setKept(view);
        setLoadFailed(false);
      })
      .catch(() => {
        if (!mountedRef.current || requestIdRef.current !== reqId) return;
        setLoadFailed(true);
      })
      .finally(() => {
        if (mountedRef.current) onDone?.();
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    loadSizes();
    return () => {
      mountedRef.current = false;
    };
  }, [loadSizes]);

  useRevisionRefresh(revision, watchTrim, busy, loadSizes);

  const retry = () => {
    setRetrying(true);
    loadSizes(() => setRetrying(false));
  };

  const runUpdate = async (method: string, params: Record<string, unknown>, fallback: string) => {
    const reqId = requestIdRef.current + 1;
    requestIdRef.current = reqId;
    setBusy(true);
    try {
      const updated = await callDaemonRpc<KeptDataView>(method, params);
      if (mountedRef.current && requestIdRef.current === reqId) {
        setKept(updated);
        setLoadFailed(false);
        if (method === "keptData.setRange" || method === "keptData.setKeepChats") {
          setWatchTrim(true);
        }
      }
    } catch (err) {
      toastRpcError(err, fallback);
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return { kept, loadFailed, retrying, busy, retry, runUpdate };
}

interface SettingsOfflineSectionProps {
  readonly isStayingOffline: boolean;
  readonly revision: number;
  readonly onStayOffline: (next: boolean) => Promise<unknown>;
}

/** Offline retention, real disk sizes (Mail read-only), and Work offline switch for This Mac. */
export function SettingsOfflineSection(props: SettingsOfflineSectionProps) {
  const { isStayingOffline, revision, onStayOffline } = props;
  const { kept, loadFailed, retrying, busy, retry, runUpdate } = useKeptDataState(revision);
  const range: KeepRange = kept?.range ?? "everything";
  const controlsDisabled = busy || kept === null;

  return (
    <SettingGroup heading="Offline">
      {loadFailed && kept === null && (
        <SettingRow name="Storage">
          <div className="flex items-center gap-2.5">
            <span className="text-[12.5px] text-ink-muted">Could not check offline storage</span>
            <button
              type="button"
              disabled={retrying}
              onClick={retry}
              className="cursor-pointer rounded-[6px] border border-hairline px-2 py-1 text-[12px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:cursor-default disabled:opacity-50"
            >
              {retrying ? "Trying…" : "Try again"}
            </button>
          </div>
        </SettingRow>
      )}
      <SettingRow name="Keep">
        <div className={controlsDisabled ? "pointer-events-none opacity-50" : undefined}>
          <SegmentedTabs
            ariaLabel="Keep"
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
      <SettingRow
        name="Mail"
        note={formatMailNote(kept?.mailBytes)}
        icon={<SourceBrandIcon kind="mail" size={20} />}
      >
        <span className="text-[12.5px] text-ink-muted">Kept by Apple Mail</span>
      </SettingRow>
      <SettingRow
        name="Chats"
        note={kept === null ? undefined : formatStorageSize(kept.chatBytes)}
        icon={<SourceBrandIcon kind="teams" size={20} />}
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
        note={kept === null ? undefined : formatStorageSize(kept.fileBytes)}
        icon={<FileText size={19} strokeWidth={1.6} aria-hidden="true" />}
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
      <SettingRow name="Work offline">
        <ToggleSwitch
          checked={isStayingOffline}
          label="Work offline"
          onChange={(next) => void onStayOffline(next)}
        />
      </SettingRow>
    </SettingGroup>
  );
}
