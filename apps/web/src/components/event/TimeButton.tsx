import { CalendarPlus } from "lucide-react";
import type { ComponentProps } from "react";

import type { MessageTime } from "@airdust/shared/messageTimes";

import { formatMinute, nameDay } from "../../lib/event/formTimes.ts";

const ICON = "ml-1 inline-block align-[-2px]";

/** A filled calendar with a check, which differs from the one that adds at a glance. */
function AddedIcon({ className }: { readonly className: string }) {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M8 2.5v4M16 2.5v4" stroke="currentColor" strokeWidth={2.2} />
      <rect x="2.5" y="4" width="19" height="17.5" rx="4" fill="currentColor" />
      <path d="m8 13 2.900 2.900L16.200 10.500" stroke="var(--accent-fg)" strokeWidth={2.4} />
    </svg>
  );
}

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
        <AddedIcon className={`${ICON} text-ink`} />
      ) : (
        <CalendarPlus
          size={15}
          strokeWidth={1.9}
          aria-hidden="true"
          className={`${ICON} text-ink-muted`}
        />
      )}
    </button>
  );
}
