import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { ShownCalendars } from "../lib/calendarColors.ts";
import { type DayTime, toDayTime, toInstant } from "../lib/dayTime.ts";
import { useClock } from "../lib/useClock.ts";
import { useSnoozePresets } from "../lib/useSnoozeData.ts";
import { SnoozeList } from "./SnoozeList.tsx";
import { SnoozePicker } from "./SnoozePicker.tsx";

interface SnoozeModalProps {
  /** Sample data stands still at this time. */
  readonly fixedNowMs: number | undefined;
  readonly revision: number;
  readonly calendars: ShownCalendars;
  readonly onPick: (label: string, wakeAt: number) => void;
  readonly onClose: () => void;
}

/**
 * Asks when an item should come back, below the Snooze clock of the reader: times that fit the day,
 * a typed time, or a day and time from a month. It appears with its times in place.
 */
export function SnoozeModal({
  fixedNowMs,
  revision,
  calendars,
  onPick,
  onClose,
}: SnoozeModalProps) {
  const popoverRef = useRef<HTMLDialogElement>(null);
  const clock = useClock(fixedNowMs);
  const presets = useSnoozePresets();
  const [pickedFrom, setPickedFrom] = useState<DayTime | null>(null);

  useEffect(() => {
    const openedFrom = document.activeElement;
    return () => {
      if (openedFrom instanceof HTMLElement) openedFrom.focus({ preventScroll: true });
    };
  }, []);

  const isPicking = pickedFrom !== null;
  useEffect(() => {
    popoverRef.current?.querySelector<HTMLElement>(isPicking ? "header input" : "input")?.focus();
  }, [isPicking]);

  const goBack = useEffectEvent(() => {
    if (isPicking) setPickedFrom(null);
    else onClose();
  });
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      goBack();
    };
    const onPointerDown = (event: MouseEvent) => {
      if (popoverRef.current?.contains(event.target as Node) === false) close();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, []);

  const shared = { clock, revision, calendars, now: toDayTime(clock.nowMs, clock.useUtc) };
  const choose = (label: string, moment: DayTime) => onPick(label, toInstant(moment, clock.useUtc));
  return (
    <dialog
      ref={popoverRef}
      open
      aria-label="Snooze until"
      className={`fixed top-[52px] right-[44px] left-auto z-50 m-0 w-[310px] overflow-clip rounded-[15px] border border-hairline-strong bg-[var(--sheet-canvas)] p-0 text-[14px] leading-5 text-ink shadow-[var(--shadow-popover)] outline-none ${
        presets === null ? "airdust-late" : ""
      }`}
    >
      {pickedFrom === null ? (
        <SnoozeList
          {...shared}
          presets={presets ?? []}
          onChoose={choose}
          onChoosePreset={(preset) => onPick(preset.label, preset.wakeAt)}
          onPickDate={setPickedFrom}
        />
      ) : (
        <SnoozePicker
          {...shared}
          initialMoment={pickedFrom}
          onChoose={choose}
          onBack={() => setPickedFrom(null)}
        />
      )}
    </dialog>
  );
}
