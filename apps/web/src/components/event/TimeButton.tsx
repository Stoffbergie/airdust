import type { ComponentProps } from "react";

import type { MessageTime } from "@airdust/shared/messageTimes";

import { formatMinute, nameDay } from "../../lib/event/formTimes.ts";
import { Icon } from "../ui/icon.tsx";

const ICON = "ml-1 inline-block align-[-2px]";

/** The words of a message that say when something is, as a button in the text. */
export function TimeButton({
  time,
  isAdded,
  step,
  children,
  ...button
}: ComponentProps<"button"> & {
  readonly time: MessageTime;
  readonly isAdded: boolean;
  /** What is being done with its event. It looks done at once, and lighter until it is. */
  readonly step: "adding" | "deleting" | undefined;
}) {
  const showsAdded = step === undefined ? isAdded : step === "adding";
  const when = `${nameDay(time.dateKey, "", "short")} at ${formatMinute(time.startMinute)}`;
  return (
    <button
      {...button}
      type="button"
      title={isAdded ? "In your calendar" : `Add to calendar, ${when}`}
      className={`mx-px inline cursor-pointer rounded-[6px] bg-ink/6 box-decoration-clone px-1.5 py-[2px] text-left font-medium text-ink transition-[background-color,opacity] hover:bg-ink/12 aria-expanded:bg-ink/12 ${step === undefined ? "" : "opacity-55"}`}
    >
      {children}
      {showsAdded ? (
        <Icon name="calendar-check" size="small" filled className={`${ICON} text-ink`} />
      ) : (
        <Icon name="calendar-plus" size="small" className={`${ICON} text-ink-muted`} />
      )}
    </button>
  );
}
