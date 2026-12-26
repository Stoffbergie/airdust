import { Check, Cloud, CloudOff, Loader2, Sun } from "lucide-react";
import { type ComponentProps, useEffect, useState } from "react";

import type { NetworkView } from "@airdust/contracts";

import { formatSyncedTime } from "../lib/networkActions.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { PopPanel } from "./ui/pop-panel.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const UP_TO_DATE_MS = 2500;

interface SidebarNetworkSignProps {
  readonly network: NetworkView | undefined;
  readonly collapsed?: boolean | undefined;
  readonly onTryAgain: () => Promise<unknown>;
  readonly onStayOffline: (next: boolean) => Promise<unknown>;
  readonly onOpenWhatToKeep: () => void;
  readonly onOpenBackOnline?: (() => void) | undefined;
}

function useUpToDateFlash(state: NetworkView["state"] | undefined): boolean {
  const [prevState, setPrevState] = useState<NetworkView["state"] | undefined>(state);
  const [showUpToDate, setShowUpToDate] = useState(false);
  if (state !== prevState) {
    setPrevState(state);
    setShowUpToDate(prevState === "syncing" && state === "online");
  }
  useEffect(() => {
    if (!showUpToDate) return;
    const timer = window.setTimeout(() => setShowUpToDate(false), UP_TO_DATE_MS);
    return () => window.clearTimeout(timer);
  }, [showUpToDate]);
  return showUpToDate && state === "online";
}

function OfflineTriggerButton({
  collapsed,
  open,
  ...buttonProps
}: Omit<ComponentProps<"button">, "aria-label" | "className"> & {
  readonly collapsed: boolean;
  readonly open: boolean;
}) {
  const button = (
    <button
      type="button"
      {...buttonProps}
      aria-label="Offline"
      className={`airdust-sidebar-item flex cursor-pointer items-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-[var(--sidebar-ink-active)] ${
        collapsed
          ? "h-8 w-8 justify-center"
          : "h-[31px] w-full gap-2.5 px-2.5 text-[13.5px] font-medium"
      } ${open ? "airdust-sidebar-active text-[var(--sidebar-ink-active)]" : ""}`}
    >
      <CloudOff size={15.5} strokeWidth={1.85} aria-hidden="true" />
      {!collapsed && <span>Offline</span>}
    </button>
  );
  return collapsed ? <IconTooltip label="Offline">{button}</IconTooltip> : button;
}

function OfflinePopoverContent(props: {
  readonly network: NetworkView;
  readonly onTryAgain: () => Promise<unknown>;
  readonly onStayOffline: (next: boolean) => Promise<unknown>;
  readonly onOpenWhatToKeep: () => void;
  readonly onClose: () => void;
}) {
  const syncedLabel = formatSyncedTime(props.network.lastSyncedAt);
  const stayingOffline = props.network.isStayingOffline;
  return (
    <div className="flex flex-col gap-0.5">
      {stayingOffline ? (
        <div className="flex flex-col gap-0.5 rounded-[9px] px-2.5 py-2">
          <div className="flex items-center gap-2.5 text-[13.5px] font-medium">
            <Cloud
              size={17}
              strokeWidth={1.6}
              className="shrink-0 text-ink-secondary"
              aria-hidden="true"
            />
            <button
              type="button"
              disabled
              aria-describedby="offline-stay-note"
              className="flex-1 cursor-default text-left text-ink-muted"
            >
              Try again
            </button>
            {syncedLabel !== undefined && (
              <span className="shrink-0 text-[12px] font-normal text-ink-secondary tabular-nums">
                Synced {syncedLabel}
              </span>
            )}
          </div>
          <p id="offline-stay-note" className="pl-[27px] text-[12px] text-ink-secondary">
            Stay offline is on
          </p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            props.onClose();
            void props.onTryAgain();
          }}
          className="flex h-[36px] w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-[13.5px] font-medium text-ink transition-colors hover:bg-surface-hover"
        >
          <Cloud size={17} strokeWidth={1.6} className="shrink-0 text-ink-secondary" />
          <span className="flex-1 text-left">Try again</span>
          {syncedLabel !== undefined && (
            <span className="text-[12px] font-normal text-ink-muted tabular-nums">
              Synced {syncedLabel}
            </span>
          )}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          props.onClose();
          props.onOpenWhatToKeep();
        }}
        className="flex h-[36px] w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-[13.5px] font-medium text-ink transition-colors hover:bg-surface-hover"
      >
        <Sun size={17} strokeWidth={1.6} className="shrink-0 text-ink-secondary" />
        <span className="flex-1 text-left">What to keep</span>
      </button>
      <div className="flex h-[36px] items-center gap-2.5 rounded-[9px] px-2.5 text-[13.5px] font-medium text-ink">
        <CloudOff size={17} strokeWidth={1.6} className="shrink-0 text-ink-secondary" />
        <span className="flex-1">Stay offline</span>
        <ToggleSwitch
          checked={props.network.isStayingOffline}
          onChange={(next) => void props.onStayOffline(next)}
          label="Stay offline"
        />
      </div>
    </div>
  );
}

function SyncingOrReadySign(props: {
  readonly isSyncing: boolean;
  readonly collapsed: boolean;
  readonly onOpenBackOnline?: (() => void) | undefined;
}) {
  const label = props.isSyncing ? "Syncing" : "Up to date";
  const icon = props.isSyncing ? (
    <Loader2 size={15} strokeWidth={1.9} className="animate-spin motion-reduce:animate-none" />
  ) : (
    <Check size={15} strokeWidth={2} />
  );
  if (props.collapsed) {
    return (
      <IconTooltip label={label}>
        <button
          type="button"
          onClick={props.onOpenBackOnline}
          disabled={props.onOpenBackOnline === undefined}
          aria-label={label}
          className="airdust-sidebar-item inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] disabled:cursor-default"
        >
          {icon}
        </button>
      </IconTooltip>
    );
  }
  const body = (
    <>
      {icon}
      <span>{label}</span>
    </>
  );
  if (props.onOpenBackOnline !== undefined) {
    return (
      <button
        type="button"
        onClick={props.onOpenBackOnline}
        className="airdust-sidebar-item flex h-[31px] w-full cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-[13.5px] font-medium text-[var(--sidebar-muted)] hover:text-[var(--sidebar-ink-active)]"
      >
        {body}
      </button>
    );
  }
  return (
    <div className="flex h-[31px] items-center gap-2.5 px-2.5 text-[13.5px] font-medium text-[var(--sidebar-muted)]">
      {body}
    </div>
  );
}

/** Bottom-of-sidebar network sign showing Offline (with popover), Syncing, or Up to date. */
export function SidebarNetworkSign(props: SidebarNetworkSignProps) {
  const { network, collapsed = false } = props;
  const [open, setOpen] = useState(false);
  const showUpToDate = useUpToDateFlash(network?.state);
  if (network?.state !== "offline" && open) {
    setOpen(false);
  }
  if (network === undefined) return null;
  if (network.state === "offline") {
    return (
      <PopPanel
        label="Offline"
        side="top"
        align="start"
        className="w-[260px] p-1.5"
        isOpen={open}
        onOpenChange={setOpen}
        trigger={<OfflineTriggerButton collapsed={collapsed} open={open} />}
      >
        <OfflinePopoverContent
          network={network}
          onTryAgain={props.onTryAgain}
          onStayOffline={props.onStayOffline}
          onOpenWhatToKeep={props.onOpenWhatToKeep}
          onClose={() => setOpen(false)}
        />
      </PopPanel>
    );
  }
  const hasBackSummary = network.state === "online" && network.backSince !== undefined;
  if (network.state === "syncing" || showUpToDate || hasBackSummary) {
    return (
      <SyncingOrReadySign
        isSyncing={network.state === "syncing"}
        collapsed={collapsed}
        onOpenBackOnline={props.onOpenBackOnline}
      />
    );
  }
  return null;
}
