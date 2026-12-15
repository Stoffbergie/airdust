import { CheckCheckIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { ReadReceiptReader } from "@teamdust/contracts";

import { formatClock, formatDayLine, formatExact } from "../lib/dayWords.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { MARKER_ICON } from "./ui/icons.tsx";

const POPOVER_WIDTH = 248;
const POPOVER_MAX_HEIGHT = 240;
const CLOSE_DELAY_MS = 120;

interface SeenByPopoverProps {
  readonly isDirectChat: boolean;
  readonly readByCount: number;
  readonly readers: ReadonlyArray<ReadReceiptReader>;
  readonly nowMillis: number;
}

function formatSeenTime(readUpToMs: number, nowMillis: number): string {
  const iso = new Date(readUpToMs).toISOString();
  const day = formatDayLine(iso, nowMillis);
  const clock = formatClock(iso);
  if (day === "Today" || day.length === 0) return clock;
  return `${day} ${clock}`;
}

/** Quiet seen indicator with a warm-stone hover popover showing who read the message and when. */
export function SeenByPopover({
  isDirectChat,
  readByCount,
  readers,
  nowMillis,
}: SeenByPopoverProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [anchor, setAnchor] = useState<
    | { readonly left: number; readonly bottom: number; readonly top?: undefined }
    | { readonly left: number; readonly top: number; readonly bottom?: undefined }
    | null
  >(null);

  const count = Math.max(readers.length, Math.max(0, readByCount - 1));
  const label = isDirectChat ? "Seen" : `Seen by ${count}`;
  const hasReaders = readers.length > 0;
  const open = anchor !== null && hasReaders;

  const cancelCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeNow = useCallback(() => {
    cancelCloseTimer();
    setAnchor(null);
  }, [cancelCloseTimer]);

  const scheduleClose = useCallback(() => {
    cancelCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setAnchor(null);
    }, CLOSE_DELAY_MS);
  }, [cancelCloseTimer]);

  const openFromTrigger = useCallback(() => {
    cancelCloseTimer();
    if (!hasReaders) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const left = Math.max(12, Math.min(rect.left, viewportW - POPOVER_WIDTH - 12));
    const estimatedHeight = Math.min(POPOVER_MAX_HEIGHT, 44 + readers.length * 32);
    const fitsAbove = rect.top - estimatedHeight - 8 >= 12;
    if (fitsAbove) {
      setAnchor({ left, bottom: viewportH - rect.top + 6 });
    } else {
      setAnchor({ left, top: Math.min(rect.bottom + 6, viewportH - estimatedHeight - 12) });
    }
  }, [cancelCloseTimer, hasReaders, readers.length]);

  useEffect(() => {
    return () => {
      cancelCloseTimer();
    };
  }, [cancelCloseTimer]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        (popoverRef.current && popoverRef.current.contains(target)) ||
        (triggerRef.current && triggerRef.current.contains(target))
      ) {
        return;
      }
      closeNow();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeNow();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [closeNow, open]);

  if (!hasReaders) {
    return (
      <div className="mt-1 flex items-center gap-1 text-meta text-muted">
        <CheckCheckIcon {...MARKER_ICON} aria-hidden="true" />
        <span>{label}</span>
      </div>
    );
  }

  return (
    <div className="mt-1 flex items-center">
      <button
        ref={triggerRef}
        type="button"
        data-seen-by-trigger
        aria-expanded={open}
        aria-haspopup="dialog"
        onMouseEnter={openFromTrigger}
        onMouseLeave={scheduleClose}
        onFocus={openFromTrigger}
        onBlur={scheduleClose}
        onClick={() => {
          if (open) closeNow();
          else openFromTrigger();
        }}
        className="inline-flex items-center gap-1 rounded-clip text-meta text-muted transition-colors duration-120 hover:text-secondary focus-visible:text-secondary focus-visible:outline-none"
      >
        <CheckCheckIcon {...MARKER_ICON} aria-hidden="true" />
        <span>{label}</span>
      </button>

      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popoverRef}
              role="dialog"
              aria-label={label}
              data-seen-by-popover
              style={
                anchor.bottom !== undefined
                  ? { left: anchor.left, bottom: anchor.bottom }
                  : { left: anchor.left, top: anchor.top }
              }
              onMouseEnter={cancelCloseTimer}
              onMouseLeave={scheduleClose}
              className="fixed z-50 w-[248px] animate-(--animate-popover-in) rounded-popover border border-popover-border bg-popover p-2.5 shadow-popover"
            >
              <div className="mb-1.5 text-meta font-medium text-secondary">
                {readers.length === 1 ? "Seen by" : `Seen by ${readers.length}`}
              </div>
              <ul className="max-h-[192px] space-y-1.5 overflow-y-auto">
                {readers.map((reader) => {
                  const readAtIso =
                    reader.readAtMs !== null ? new Date(reader.readAtMs).toISOString() : null;
                  return (
                    <li
                      key={reader.userMri}
                      data-seen-by-reader={reader.userMri}
                      className="flex items-center gap-2 text-label"
                    >
                      <SenderAvatar label={reader.displayName} seed={reader.userMri} size={20} />
                      <span className="min-w-0 flex-1 truncate text-fg">{reader.displayName}</span>
                      {reader.readAtMs !== null && readAtIso !== null ? (
                        <span
                          title={formatExact(readAtIso)}
                          className="shrink-0 text-meta text-muted tabular"
                        >
                          {formatSeenTime(reader.readAtMs, nowMillis)}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
