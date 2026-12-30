import { PanelLeft } from "lucide-react";

import type { useCalendarList } from "../lib/calendarVisibility.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

/** Hides the month and the calendars beside the grid, or brings them back. */
export function CalendarListButton({
  list,
}: {
  readonly list: ReturnType<typeof useCalendarList>;
}) {
  const label = list.isOpen ? "Hide month and calendars" : "Show month and calendars";
  return (
    <IconTooltip label={label}>
      <button
        type="button"
        onClick={list.toggle}
        aria-label={label}
        className="airdust-press inline-flex h-[26px] w-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
      >
        <PanelLeft size={15} strokeWidth={1.85} />
      </button>
    </IconTooltip>
  );
}
