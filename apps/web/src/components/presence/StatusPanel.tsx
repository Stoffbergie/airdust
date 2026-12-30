import { CalendarOff, ChevronRight, ClockPlus, type LucideIcon, Pencil, X } from "lucide-react";
import { useState } from "react";

import type { OwnPresenceView, OwnStatus } from "@airdust/contracts";

import {
  clearOwnStatus,
  describeDate,
  describeEnd,
  findStatusEnd,
  nameDuration,
  READY_STATUSES,
  setOwnStatus,
} from "../../lib/ownPresence.ts";
import type { Clock } from "../../lib/useClock.ts";
import { PresenceAccounts } from "./PresenceAccounts.tsx";
import { draftFrom, type StatusDraft, StatusForm } from "./StatusForm.tsx";

const HALF_HOUR_MS = 30 * 60_000;
const ROW_CLASS =
  "flex h-[38px] w-full cursor-pointer items-center gap-3 rounded-[9px] px-2.5 text-left text-[13.5px] font-medium text-ink transition-colors hover:bg-surface-hover";

function StatusAction(props: {
  readonly icon: LucideIcon;
  readonly name: string;
  /** What it leads to. */
  readonly result: string;
  readonly onChoose: () => void;
}) {
  const Icon = props.icon;
  return (
    <button type="button" onClick={props.onChoose} className={ROW_CLASS}>
      <Icon
        size={17}
        strokeWidth={1.7}
        aria-hidden="true"
        className="w-5 text-[var(--toolbar-icon)]"
      />
      <span className="flex-1">{props.name}</span>
      <span className="font-normal text-ink-muted tabular-nums">{props.result}</span>
    </button>
  );
}

function CurrentStatus(props: {
  readonly status: OwnStatus;
  readonly isAway: boolean;
  readonly clock: Clock;
  readonly onEdit: () => void;
}) {
  const { status, clock } = props;
  const { untilMs } = status;
  const laterMs = untilMs === undefined ? undefined : untilMs + HALF_HOUR_MS;
  return (
    <>
      <div className="flex h-11 items-center gap-3 rounded-[11px] bg-soft px-3">
        <span className="text-[19px]">{status.emoji}</span>
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium" title={status.text}>
          {status.text}
        </span>
        {untilMs !== undefined && (
          <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">
            until {describeEnd(untilMs, clock)}
          </span>
        )}
      </div>
      <div className="pt-2">
        {laterMs !== undefined && (
          <StatusAction
            icon={ClockPlus}
            name="30 minutes longer"
            result={`until ${describeEnd(laterMs, clock)}`}
            onChoose={() => void setOwnStatus({ ...status, untilMs: laterMs })}
          />
        )}
        <StatusAction
          icon={Pencil}
          name="Change status"
          result="Words, emoji or time"
          onChoose={props.onEdit}
        />
        <StatusAction
          icon={X}
          name="Clear status"
          result={props.isAway ? "Out of office again" : "Online again"}
          onChoose={() => void clearOwnStatus()}
        />
      </div>
    </>
  );
}

function ReadyStatuses({ clock }: { readonly clock: Clock }) {
  return (
    <>
      <h3 className="px-2.5 pt-3 pb-1 text-[12.5px] text-ink-muted">Set for all accounts</h3>
      {READY_STATUSES.map(({ emoji, text, duration }) => (
        <button
          key={text}
          type="button"
          onClick={() =>
            void setOwnStatus({ emoji, text, untilMs: findStatusEnd(duration, clock) })
          }
          className={ROW_CLASS}
        >
          <span className="w-5 text-center text-[17px]">{emoji}</span>
          <span className="flex-1">{text}</span>
          <span className="font-normal text-ink-muted">{nameDuration(duration)}</span>
        </button>
      ))}
    </>
  );
}

function OutOfOfficeRow(props: {
  readonly view: OwnPresenceView;
  readonly clock: Clock;
  readonly onOpen: () => void;
}) {
  const { outOfOffice } = props.view;
  return (
    <button type="button" onClick={props.onOpen} className={ROW_CLASS}>
      <CalendarOff size={17} strokeWidth={1.7} aria-hidden="true" className="w-5 text-[#a78bfa]" />
      <span className="flex-1">Out of office</span>
      {outOfOffice !== undefined && (
        <span className="font-normal text-ink-muted">
          {`${describeDate(outOfOffice.fromMs, props.clock)} to ${describeDate(outOfOffice.backMs, props.clock)}`}
        </span>
      )}
      <ChevronRight size={15} aria-hidden="true" className="text-ink-muted" />
    </button>
  );
}

/** What there is to do and see while nothing is being written. */
function StatusOverview(props: {
  readonly view: OwnPresenceView;
  readonly clock: Clock;
  readonly nextMeetingMs: number | undefined;
  readonly isShowingAccounts: boolean;
  readonly onToggleAccounts: () => void;
  readonly onOpenOutOfOffice: () => void;
}) {
  const { view, clock, nextMeetingMs } = props;
  const { status } = view;
  const isMeetingCovered =
    status !== undefined &&
    nextMeetingMs !== undefined &&
    nextMeetingMs < (status.untilMs ?? Infinity);
  return (
    <>
      {status === undefined && <ReadyStatuses clock={clock} />}
      <OutOfOfficeRow view={view} clock={clock} onOpen={props.onOpenOutOfOffice} />
      <div className="mx-2.5 my-1.5 h-px bg-hairline" />
      <PresenceAccounts
        view={view}
        clock={clock}
        isOpen={props.isShowingAccounts}
        onToggle={props.onToggleAccounts}
      />
      {isMeetingCovered && (
        <p className="px-2.5 pt-1.5 pb-1 text-[12.5px] text-ink-muted">
          Your {describeEnd(nextMeetingMs, clock)} meeting does not change this.
        </p>
      )}
    </>
  );
}

/** Sets what the owner is up to, and shows what people see on each account. */
export function StatusPanel(props: {
  readonly view: OwnPresenceView;
  readonly clock: Clock;
  /** When the next meeting starts, if there is one today. */
  readonly nextMeetingMs: number | undefined;
  readonly onOpenOutOfOffice: () => void;
}) {
  const { view, clock } = props;
  const [draft, setDraft] = useState<StatusDraft>();
  const [isShowingAccounts, setIsShowingAccounts] = useState(false);
  const { status } = view;
  return (
    <>
      {status !== undefined && draft === undefined ? (
        <CurrentStatus
          status={status}
          isAway={(view.outOfOffice?.fromMs ?? Infinity) <= clock.nowMs}
          clock={clock}
          onEdit={() => setDraft(draftFrom(status))}
        />
      ) : (
        <StatusForm
          draft={draft}
          takesFocus={status !== undefined}
          clock={clock}
          onChange={setDraft}
          onDone={() => setDraft(undefined)}
        />
      )}
      {draft === undefined && (
        <StatusOverview
          {...props}
          isShowingAccounts={isShowingAccounts}
          onToggleAccounts={() => setIsShowingAccounts(!isShowingAccounts)}
        />
      )}
    </>
  );
}
