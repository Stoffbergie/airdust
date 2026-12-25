// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";
import { Calendar } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { timeOnDay } from "@airdust/shared/inboxTime";

import type { SnoozeContextView } from "../lib/workspaceTypes.ts";

interface SnoozeModalProps {
  readonly context: SnoozeContextView | null;
  readonly onPick: (label: string, wakeAt: number) => void;
  readonly onClose: () => void;
}

function toDateTimeInputValue(ts: number): string {
  const local = new Date(ts - new Date(ts).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function CustomSnoozeTime({ onPick }: { readonly onPick: SnoozeModalProps["onPick"] }) {
  const [openedAt] = useState(() => Date.now());
  const [customTime, setCustomTime] = useState(() =>
    toDateTimeInputValue(timeOnDay(openedAt, { dayOffset: 1, hour: 9 })),
  );
  const wakeAt = new Date(customTime).getTime();
  const isUsable = Number.isFinite(wakeAt) && wakeAt > openedAt;
  return (
    <form
      className="flex items-center justify-between gap-2 px-2 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (!isUsable) return;
        if (wakeAt <= Date.now()) {
          toast("That time has passed. Choose a later one");
          return;
        }
        onPick("Custom", wakeAt);
      }}
    >
      <input
        type="datetime-local"
        aria-label="Snooze until date and time"
        value={customTime}
        onChange={(event) => setCustomTime(event.target.value)}
        className="min-w-0 flex-1 rounded-[6px] border border-hairline-strong bg-[var(--sheet-canvas)] px-2 py-1 text-[12px] text-ink"
      />
      <button
        type="submit"
        disabled={!isUsable}
        className="cursor-pointer rounded-[6px] bg-accent px-2.5 py-1 text-[12px] font-semibold text-accent-fg disabled:cursor-default disabled:opacity-40"
      >
        Snooze
      </button>
    </form>
  );
}

function moveFocus(dialog: HTMLDialogElement, step: number): void {
  const options = [...dialog.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const current = options.findIndex((option) => option === document.activeElement);
  options[(current + step + options.length) % options.length]?.focus();
}

function SnoozeBusyStrip({ context }: { readonly context: SnoozeContextView | null }) {
  const windowStart = context?.windowStartHour ?? 10;
  const windowEnd = context?.windowEndHour ?? 16;
  const span = Math.max(1, windowEnd - windowStart);
  const midHour = Math.round((windowStart + windowEnd) / 2);

  return (
    <div className="border-b border-hairline px-3.5 pb-3">
      <div className="relative h-[6px] overflow-hidden rounded-full bg-surface-selected">
        {(context?.busyBlocks ?? []).map((block) => {
          const leftPct = Math.max(0, ((block.startHour - windowStart) / span) * 100);
          const widthPct = Math.min(
            100 - leftPct,
            Math.max(4, (block.durationMinutes / 60 / span) * 100),
          );
          const color =
            block.calendarTone === "personal" ? "var(--ev-personal-dot)" : "var(--ev-work-dot)";
          return (
            <span
              key={`${block.title}-${String(block.startHour)}`}
              style={{
                left: `${String(leftPct)}%`,
                width: `${String(widthPct)}%`,
                background: color,
              }}
              className="absolute inset-y-0 rounded-full opacity-75"
            />
          );
        })}
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-ink-muted tabular-nums">
        <span>Today {String(windowStart).padStart(2, "0")}:00</span>
        <span>{String(midHour).padStart(2, "0")}:00</span>
        <span>{String(windowEnd).padStart(2, "0")}:00</span>
      </div>
    </div>
  );
}

/**
 * Anchored Snooze popover (`01d`, `11`) pinned below the reader Snooze clock with no dimmed
 * backdrop scrim, a compact 6px availability strip, and `Pick date & time…`. It appears with its
 * times in place, and without them only when they take a while.
 */
export function SnoozeModal({ context, onPick, onClose }: SnoozeModalProps) {
  const [pickingCustom, setPickingCustom] = useState(false);
  const popoverRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const openedFrom = document.activeElement;
    popoverRef.current?.focus();
    return () => {
      if (openedFrom instanceof HTMLElement) openedFrom.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "t") {
        event.preventDefault();
        setPickingCustom(true);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (popoverRef.current === null || event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        moveFocus(popoverRef.current, event.key === "ArrowDown" ? 1 : -1);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (popoverRef.current !== null && !popoverRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [onClose]);

  const presets = context?.presets ?? [];
  const isLoaded = context !== null;

  useEffect(() => {
    if (isLoaded && !pickingCustom) popoverRef.current?.querySelector("button")?.focus();
  }, [isLoaded, pickingCustom]);

  return (
    <dialog
      ref={popoverRef}
      open
      tabIndex={-1}
      aria-label="Snooze until"
      className={`fixed top-[52px] right-[44px] left-auto z-50 m-0 w-[310px] overflow-hidden rounded-[13px] border border-hairline-strong bg-[var(--sheet-canvas)] p-0 text-ink shadow-[var(--shadow-popover)] outline-none ${
        isLoaded ? "" : "airdust-late"
      }`}
    >
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
        <span className="text-[12.5px] font-semibold text-ink">Snooze until</span>
        <span className="text-[11.5px] text-ink-muted tabular-nums">
          {context === null ? "Checking calendar..." : context.nextFreeLabel}
        </span>
      </div>
      <SnoozeBusyStrip context={context} />
      <div className="p-1.5">
        {presets.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onPick(opt.label, opt.wakeAt)}
            className="airdust-row flex h-[38px] w-full cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 text-left text-[13px] outline-none focus:bg-surface-selected"
          >
            <span className="truncate font-medium text-ink">{opt.label}</span>
            <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{opt.detail}</span>
          </button>
        ))}
      </div>
      <div className="border-t border-hairline p-1.5">
        {pickingCustom ? (
          <CustomSnoozeTime onPick={onPick} />
        ) : (
          <button
            type="button"
            onClick={() => setPickingCustom(true)}
            className="airdust-row flex h-[36px] w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 text-[13px] text-ink-secondary outline-none hover:text-ink focus:bg-surface-selected"
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <Calendar size={14} strokeWidth={1.85} className="text-ink-muted" />
              <span>Pick date &amp; time…</span>
            </span>
          </button>
        )}
      </div>
    </dialog>
  );
}
