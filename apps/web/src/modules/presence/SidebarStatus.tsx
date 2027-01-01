import { type ComponentProps, useState } from "react";

import type { OwnPresenceAccount, OwnPresenceView } from "@airdust/contracts";

import { type Clock, useClock } from "../../ui/behaviour/useClock.ts";
import { IconTooltip } from "../../ui/popups/icon-tooltip.tsx";
import { PopPanel } from "../../ui/popups/pop-panel.tsx";
import { OutOfOfficeDialog } from "./OutOfOfficeDialog.tsx";
import { describeEnd } from "./ownPresence.ts";
import { PresenceFace } from "./PresenceFace.tsx";
import { StatusPanel } from "./StatusPanel.tsx";

interface ShortStatus {
  readonly emoji?: string;
  readonly dot: OwnPresenceAccount["shows"];
  readonly label: string;
  readonly note?: string | undefined;
}

/** Says in one line how the owner looks to others, over all accounts. */
function summarize({ status, accounts }: OwnPresenceView, clock: Clock): ShortStatus {
  if (status !== undefined) {
    const note = status.untilMs === undefined ? undefined : describeEnd(status.untilMs, clock);
    return { emoji: status.emoji, dot: "status", label: status.text, note };
  }
  const count = (shows: OwnPresenceAccount["shows"]) =>
    accounts.filter((account) => account.shows === shows).length;
  const inMeeting = accounts.filter(({ shows, isThere }) => shows === "busy" && isThere);
  const busy = inMeeting.filter(({ isWaiting }) => !isWaiting).length;
  if (count("online") + inMeeting.length - busy > 0) {
    const note = busy === 0 ? undefined : `${String(busy)} busy`;
    return { dot: "online", label: "Online", note };
  }
  if (busy > 0) return { dot: "busy", label: "Busy" };
  if (count("outOfOffice") > 0) return { dot: "outOfOffice", label: "Out of office" };
  return { dot: "offline", label: "Offline" };
}

function StatusButton({
  face,
  short,
  isFolded,
  isOpen,
  ...button
}: Omit<ComponentProps<"button">, "aria-label" | "className"> & {
  readonly face: OwnPresenceView["face"];
  readonly short: ShortStatus;
  readonly isFolded: boolean;
  readonly isOpen: boolean;
}) {
  const { emoji, dot, label, note } = short;
  const row = (
    <button
      type="button"
      {...button}
      data-fold="status"
      aria-label={`Your status: ${label}`}
      className={`airdust-sidebar-item flex cursor-pointer items-center rounded-[7px] hover:bg-[var(--sidebar-hover)] ${
        isFolded
          ? "h-8 w-8 justify-center"
          : "h-[31px] w-full gap-2.5 px-2.5 text-[13.5px] font-medium tracking-[-0.01em]"
      } ${
        isOpen
          ? "airdust-sidebar-active text-[var(--sidebar-ink-active)] [--face-ground:var(--sidebar-active)]"
          : "text-[var(--sidebar-ink)] [--face-ground:var(--sidebar-bg)] hover:[--face-ground:var(--sidebar-hover)]"
      }`}
    >
      <span className="flex w-[15.5px] shrink-0 items-center justify-center">
        <PresenceFace face={face} emoji={emoji} shows={dot} />
      </span>
      {!isFolded && (
        <>
          <span className="airdust-fold-in min-w-0 flex-1 truncate text-left">{label}</span>
          {note !== undefined && (
            <span className="shrink-0 text-[12.5px] font-normal text-[var(--sidebar-muted)] tabular-nums">
              {note}
            </span>
          )}
        </>
      )}
    </button>
  );
  if (!isFolded) return row;
  return (
    <IconTooltip label={label} side="right" disabled={isOpen}>
      {row}
    </IconTooltip>
  );
}

/**
 * How the owner looks to others, at the bottom of the sidebar. A click changes it. Offline only a
 * time away that is being planned stays open.
 */
export function SidebarStatus(props: {
  readonly view: OwnPresenceView;
  /** Sample data stands still at this time. */
  readonly fixedNowMs: number | undefined;
  readonly nextMeetingMs: number | undefined;
  readonly isFolded: boolean;
  readonly isOffline: boolean;
}) {
  const { view, isFolded } = props;
  const clock = useClock(props.fixedNowMs);
  const [isOpen, setIsOpen] = useState(false);
  const [isPlanningAway, setIsPlanningAway] = useState(false);
  if (props.isOffline && isOpen) setIsOpen(false);
  return (
    <>
      {!props.isOffline && (
        <PopPanel
          label="Your status"
          side="top"
          className="w-[380px] max-w-[calc(100vw-16px)] p-3"
          isOpen={isOpen}
          onOpenChange={setIsOpen}
          returnsFocus={!isPlanningAway}
          trigger={
            <StatusButton
              face={view.face}
              short={summarize(view, clock)}
              isFolded={isFolded}
              isOpen={isOpen}
            />
          }
        >
          <StatusPanel
            view={view}
            clock={clock}
            nextMeetingMs={props.nextMeetingMs}
            onOpenOutOfOffice={() => {
              setIsPlanningAway(true);
              setIsOpen(false);
            }}
          />
        </PopPanel>
      )}
      {isPlanningAway && (
        <OutOfOfficeDialog view={view} clock={clock} onClose={() => setIsPlanningAway(false)} />
      )}
    </>
  );
}
