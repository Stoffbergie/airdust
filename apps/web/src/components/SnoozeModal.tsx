// @effect-diagnostics globalDate:off
import { Calendar } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { SnoozeContextView } from "../lib/workspaceTypes.ts";

interface SnoozeModalProps {
  readonly context: SnoozeContextView | null;
  readonly nowMs: number;
  readonly onPick: (label: string, wakeAt?: number) => void;
  readonly onClose: () => void;
}

function computeLocalCustomWakeAt(customTime: string, nowMs: number): number {
  const [hStr, mStr] = customTime.split(":");
  const h = Number(hStr ?? 15);
  const m = Number(mStr ?? 30);
  const base = new Date(nowMs);
  const candidate = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    Number.isFinite(h) ? h : 15,
    Number.isFinite(m) ? m : 30,
    0,
    0,
  ).getTime();
  return candidate > nowMs ? candidate : candidate + 86_400_000;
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
 * backdrop scrim, a compact 6px availability strip, and `Pick date & time… ⌘T`.
 */
export function SnoozeModal({ context, nowMs, onPick, onClose }: SnoozeModalProps) {
  const [pickingCustom, setPickingCustom] = useState(false);
  const [customTime, setCustomTime] = useState("15:30");
  const popoverRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "t") {
        event.preventDefault();
        setPickingCustom(true);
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

  return (
    <dialog
      ref={popoverRef}
      open
      aria-label="Snooze until"
      className="airdust-popover-enter fixed top-[52px] right-[44px] left-auto z-50 m-0 w-[310px] overflow-hidden rounded-[13px] border border-hairline-strong bg-[var(--sheet-canvas)] p-0 text-ink shadow-[var(--shadow-popover)]"
    >
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
        <span className="text-[12.5px] font-semibold text-ink">Snooze until</span>
        <span className="text-[11.5px] text-ink-muted tabular-nums">
          {context?.nextFreeLabel ?? "Checking calendar..."}
        </span>
      </div>
      <SnoozeBusyStrip context={context} />
      <div className="p-1.5">
        {presets.map((opt, idx) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onPick(`${opt.label} (${opt.detail})`, opt.wakeAt)}
            className={`airdust-row flex h-[38px] w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 text-[13px] ${
              idx === 0 ? "bg-surface-selected" : ""
            }`}
          >
            <span className="font-medium text-ink">{opt.label}</span>
            <span className="text-[12px] text-ink-muted tabular-nums">{opt.detail}</span>
          </button>
        ))}
      </div>
      <div className="border-t border-hairline p-1.5">
        {pickingCustom ? (
          <div className="flex items-center justify-between gap-2 px-2 py-1">
            <input
              type="time"
              aria-label="Custom snooze time"
              value={customTime}
              onChange={(event) => setCustomTime(event.target.value)}
              className="rounded-[6px] border border-hairline-strong bg-[var(--sheet-canvas)] px-2 py-1 text-[12px] text-ink"
            />
            <button
              type="button"
              onClick={() => {
                const wakeAt = computeLocalCustomWakeAt(customTime, nowMs);
                const prefix =
                  new Date(wakeAt).getDate() === new Date(nowMs).getDate() ? "Today" : "Tomorrow";
                onPick(`${prefix} ${customTime}`, wakeAt);
              }}
              className="cursor-pointer rounded-[6px] bg-accent px-2.5 py-1 text-[12px] font-semibold text-accent-fg"
            >
              Snooze
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setPickingCustom(true)}
            className="airdust-row flex h-[36px] w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 text-[13px] text-ink-secondary hover:text-ink"
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <Calendar size={14} strokeWidth={1.85} className="text-ink-muted" />
              <span>Pick date &amp; time…</span>
            </span>
            <kbd className="text-[11px] font-medium text-ink-muted">⌘T</kbd>
          </button>
        )}
      </div>
    </dialog>
  );
}
