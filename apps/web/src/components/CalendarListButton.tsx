import { PanelLeft } from "lucide-react";
import { flushSync } from "react-dom";

import type { useCalendarList } from "../lib/calendarVisibility.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

const BUTTON = "[data-calendar-list-button]";

/** Moves the focus to the button that stands in the other header now. The hidden one cannot take it. */
function focusShownButton() {
  for (const button of document.querySelectorAll<HTMLElement>(BUTTON)) button.focus();
}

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
        data-calendar-list-button
        onClick={() => {
          flushSync(list.toggle);
          focusShownButton();
        }}
        aria-label={label}
        className="airdust-press inline-flex h-[26px] w-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
      >
        <PanelLeft size={15} strokeWidth={1.85} />
      </button>
    </IconTooltip>
  );
}
