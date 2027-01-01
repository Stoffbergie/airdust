// @effect-diagnostics globalDate:off
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { type DayTime, toDayTime, toInstant } from "../../../ui/behaviour/dayTime.ts";
import { useClock } from "../../../ui/behaviour/useClock.ts";
import { HeaderCover } from "../../../ui/header-cover.tsx";
import type { ShownCalendars } from "../../calendar/views/calendarColors.ts";
import { SnoozeList, type SnoozeSearch } from "./SnoozeList.tsx";
import { SnoozePicker } from "./SnoozePicker.tsx";
import { useSnoozePresets } from "./useSnoozeData.ts";

interface SnoozeModalProps {
  /** Sample data stands still at this time. */
  readonly fixedNowMs: number | undefined;
  readonly revision: number;
  readonly calendars: ShownCalendars;
  readonly isCalendarRead: boolean;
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
  isCalendarRead,
  onPick,
  onClose,
}: SnoozeModalProps) {
  const popoverRef = useRef<HTMLDialogElement>(null);
  const clock = useClock(fixedNowMs);
  const presets = useSnoozePresets(revision);
  const [search, setSearch] = useState<SnoozeSearch>({ text: "" });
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

  const now = toDayTime(clock.nowMs, clock.useUtc);
  const shared = { clock, now, revision, calendars, isCalendarRead };
  const pick = (label: string, wakeAt: number) => {
    const isStillAhead = wakeAt > (fixedNowMs ?? Date.now());
    if (isStillAhead) onPick(label, wakeAt);
  };
  const choose = (label: string, moment: DayTime) => pick(label, toInstant(moment, clock));
  return (
    <dialog
      ref={popoverRef}
      open
      aria-label="Snooze until"
      className={`airdust-pop fixed top-[52px] right-[44px] left-auto z-50 m-0 w-[310px] overflow-clip p-0 text-[14px] leading-5 outline-none ${
        presets === null ? "airdust-late" : ""
      }`}
    >
      <HeaderCover />
      {pickedFrom === null ? (
        <SnoozeList
          {...shared}
          presets={presets ?? []}
          search={search}
          onSearch={setSearch}
          onChoose={choose}
          onChoosePreset={(preset) => pick(preset.label, preset.wakeAt)}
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
