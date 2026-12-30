import { useState } from "react";

import type { OwnPresenceAccount, OwnPresenceView } from "@airdust/contracts";

import {
  addDays,
  formatDayInSentence,
  formatDayName,
  parseDateKey,
  toDateKey,
} from "../../lib/calendarDates.ts";
import { toInstant } from "../../lib/dayTime.ts";
import { useIsOffline } from "../../lib/networkContext.ts";
import { clearOutOfOffice, setOutOfOffice } from "../../lib/ownPresence.ts";
import type { Clock } from "../../lib/useClock.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { PaneDialog } from "../ui/pane-dialog.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { ToggleSwitch } from "../ui/toggle-switch.tsx";
import { DatePicker } from "./DatePicker.tsx";
import { OutOfOfficePreview } from "./OutOfOfficePreview.tsx";

interface AwayDraft {
  readonly firstDay: string;
  readonly backDay: string;
  /** What the owner wrote. Until then the message follows the dates. */
  readonly message: string | undefined;
  readonly accountIds: ReadonlySet<string>;
}

function startDraft({ outOfOffice, accounts }: OwnPresenceView, clock: Clock): AwayDraft {
  if (outOfOffice !== undefined) {
    return {
      firstDay: toDateKey(outOfOffice.fromMs, clock.useUtc),
      backDay: toDateKey(outOfOffice.backMs, clock.useUtc),
      message: outOfOffice.message,
      accountIds: new Set(outOfOffice.accountIds),
    };
  }
  const today = toDateKey(clock.nowMs, clock.useUtc);
  const nextMonday = addDays(today, 7 - ((parseDateKey(today).weekday + 6) % 7));
  return {
    firstDay: nextMonday,
    backDay: addDays(nextMonday, 7),
    message: undefined,
    accountIds: new Set(accounts.map(({ accountId }) => accountId)),
  };
}

function describeReach(source: OwnPresenceAccount["source"], address: string): string {
  return source === "slack" ? "Slack" : `Teams, and mail to ${address}`;
}

function writeMessage(backDay: string, today: string): string {
  return `I’m away until ${formatDayName(backDay, today)} and won’t read this before then.`;
}

function AccountChoices(props: {
  readonly view: OwnPresenceView;
  readonly chosenIds: ReadonlySet<string>;
  readonly onChange: (accountIds: ReadonlySet<string>) => void;
}) {
  const { view, chosenIds, onChange } = props;
  const choose = (accountId: string, isChosen: boolean) => {
    const next = new Set(chosenIds);
    if (isChosen) next.add(accountId);
    else next.delete(accountId);
    onChange(next);
  };
  return (
    <section aria-label="Accounts">
      <h3 className="pb-1.5 text-[13.5px] font-semibold">Accounts</h3>
      <ul className="rounded-[11px] bg-soft px-3.5 py-1">
        {view.accounts.map(({ accountId, source, label, address }) => {
          const isOn = chosenIds.has(accountId);
          return (
            <li key={accountId} className="flex items-center gap-3 py-2">
              <SourceBrandIcon kind={source} size={19} />
              <span className="min-w-0 flex-1 leading-[18px]">
                <span className="block truncate text-[14px] font-medium">{label}</span>
                <span className="block truncate text-[12.5px] text-ink-muted" title={address}>
                  {isOn ? describeReach(source, address) : "Stays as it is"}
                </span>
              </span>
              <ToggleSwitch
                checked={isOn}
                label={`Out of office on ${label}`}
                onChange={(next) => choose(accountId, next)}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function AwayFooter(props: {
  readonly firstDay: string;
  readonly today: string;
  readonly isOn: boolean;
  readonly canSave: boolean;
  readonly onTurnOff: () => void;
  readonly onClose: () => void;
}) {
  const { firstDay, today, isOn } = props;
  const isOffline = useIsOffline();
  const startDay = formatDayInSentence(firstDay, today);
  const startsOn = startDay === "tomorrow" ? startDay : `on ${startDay}`;
  const start = firstDay > today ? `Starts by itself ${startsOn}` : "Starts now";
  const onlineNote = isOn ? "" : start;
  return (
    <>
      <span className="mr-auto text-[13px] text-ink-muted">
        {isOffline ? "You’re offline. Changes go out once you’re back." : onlineNote}
      </span>
      {isOn ? (
        <ActionButton tone="ghost" onClick={props.onTurnOff}>
          Turn off
        </ActionButton>
      ) : (
        <ActionButton tone="ghost" onClick={props.onClose}>
          Cancel
        </ActionButton>
      )}
      <ActionButton type="submit" disabled={!props.canSave}>
        {isOn ? "Save" : "Turn on"}
      </ActionButton>
    </>
  );
}

/** Plans a time away: two dates, one message and the accounts it is for. */
export function OutOfOfficeDialog(props: {
  readonly view: OwnPresenceView;
  readonly clock: Clock;
  readonly onClose: () => void;
}) {
  const { view, clock, onClose } = props;
  const [draft, setDraft] = useState(() => startDraft(view, clock));
  const today = toDateKey(clock.nowMs, clock.useUtc);
  const { firstDay, backDay } = draft;
  const chosen = view.accounts.filter(({ accountId }) => draft.accountIds.has(accountId));
  const message = draft.message ?? writeMessage(backDay, today);
  const canSave = message.trim() !== "" && chosen.length > 0 && backDay > today;
  const change = (next: Partial<AwayDraft>) => setDraft((before) => ({ ...before, ...next }));
  const startOf = (dateKey: string) => toInstant({ dateKey, minutes: 0 }, clock);
  const { outOfOffice } = view;
  /** A day that was not changed keeps its moment, also after a move to another time zone. */
  const momentOf = (dateKey: string, savedMs: number | undefined) =>
    savedMs !== undefined && toDateKey(savedMs, clock.useUtc) === dateKey
      ? savedMs
      : startOf(dateKey);
  const save = async () => {
    if (!canSave) return;
    const isSaved = await setOutOfOffice({
      fromMs: momentOf(firstDay, outOfOffice?.fromMs),
      backMs: momentOf(backDay, outOfOffice?.backMs),
      message: message.trim(),
      accountIds: chosen.map(({ accountId }) => accountId),
    });
    if (isSaved) onClose();
  };
  const turnOff = async () => {
    if (await clearOutOfOffice()) onClose();
  };
  return (
    <PaneDialog
      label="Out of office"
      isSideFixed
      onClose={onClose}
      onSubmit={() => void save()}
      side={
        <OutOfOfficePreview
          accounts={chosen}
          status={
            (view.status?.untilMs ?? Infinity) > momentOf(firstDay, outOfOffice?.fromMs)
              ? view.status
              : undefined
          }
          isStatusOverFirst={
            (view.status?.untilMs ?? Infinity) < momentOf(backDay, outOfOffice?.backMs)
          }
          backDay={backDay}
          message={message}
          onClose={onClose}
        />
      }
      footer={
        <AwayFooter
          firstDay={firstDay}
          today={today}
          isOn={view.outOfOffice !== undefined}
          canSave={canSave}
          onTurnOff={() => void turnOff()}
          onClose={onClose}
        />
      }
    >
      <div className="grid shrink-0 grid-cols-2 gap-3">
        <DatePicker
          label="First day"
          dateKey={firstDay}
          today={today}
          earliest={today}
          onChange={(next) =>
            change({ firstDay: next, ...(backDay <= next && { backDay: addDays(next, 1) }) })
          }
        />
        <DatePicker
          label="Back on"
          dateKey={backDay}
          today={today}
          earliest={addDays(firstDay > today ? firstDay : today, 1)}
          onChange={(next) => change({ backDay: next })}
        />
      </div>
      <label className="block shrink-0">
        <span className="block pb-1.5 text-[13.5px] font-semibold">
          What people get when they write to you
        </span>
        <textarea
          value={message}
          maxLength={2000}
          onChange={(event) => change({ message: event.target.value })}
          className="block h-[104px] w-full resize-none rounded-[11px] bg-soft px-[13px] py-[11px] text-[14px] leading-[21px] text-ink outline-none"
        />
      </label>
      <AccountChoices
        view={view}
        chosenIds={draft.accountIds}
        onChange={(next) => change({ accountIds: next })}
      />
    </PaneDialog>
  );
}
