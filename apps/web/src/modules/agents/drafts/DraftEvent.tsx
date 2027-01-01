import type { AgentDraftDetailView, DraftEventView } from "@airdust/contracts";

import { useClock } from "../../../ui/behaviour/useClock.ts";
import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import { describeWhen } from "../../calendar/event/panelText.ts";
import { InviteSenderChoice } from "../../calendar/eventForm/InviteSenderChoice.tsx";
import { toDateKey } from "../../calendar/times/calendarDates.ts";

/** What a field of the event was before the draft, when it is not the same. */
function OldValue({ now, before }: { readonly now: string; readonly before: string | undefined }) {
  if (before === undefined || before === "" || before === now) return null;
  return (
    <span className="px-1 [overflow-wrap:anywhere] whitespace-pre-line text-ink-muted tabular-nums line-through">
      <span className="sr-only">Was </span>
      {before}
    </span>
  );
}

/** Whether a line is gone or replaced. Lines that were only added around it do not count. */
function losesText(now: string, before: string): boolean {
  if (before === "") return false;
  const lines = now.split("\n");
  let next = 0;
  return !before.split("\n").every((line) => {
    next = lines.indexOf(line, next) + 1;
    return next > 0;
  });
}

/**
 * When and where the event of a draft is, and which calendar it is in. A changed event shows what
 * was there.
 */
export function DraftEvent(props: {
  readonly draft: Pick<AgentDraftDetailView, "subject" | "closingText">;
  readonly event: DraftEventView;
  readonly fixedNowMs: number | undefined;
  readonly isLocked: boolean;
  readonly onChooseSender: (senderId: string) => void;
}) {
  const { draft, event } = props;
  const { nowMs, useUtc } = useClock(props.fixedNowMs);
  const todayKey = toDateKey(nowMs, useUtc);
  const when = describeWhen(event, todayKey, useUtc);
  const { before } = event;
  const oldWhen = before && describeWhen(before, todayKey, useUtc);
  const isRenamed = before !== undefined && before.title !== draft.subject;
  const losesNotes = before !== undefined && losesText(draft.closingText, before.notes);
  return (
    <div className="flex flex-col gap-1 px-6 pt-5 pb-5 text-[14px] leading-6 text-ink">
      {isRenamed && (
        <FieldRow icon={<Icon name="pen" size="large" />}>
          <span className="px-1 [overflow-wrap:anywhere]">{draft.subject}</span>
          <OldValue now={draft.subject} before={before.title} />
        </FieldRow>
      )}
      <FieldRow icon={<Icon name="clock" size="large" />}>
        <span className="px-1 tabular-nums">{when}</span>
        <OldValue now={when} before={oldWhen} />
      </FieldRow>
      {before?.isOneOfSeries === true && (
        <FieldRow icon={<Icon name="repeat" size="large" />}>
          <span className="px-1">Only this date changes, not the other ones</span>
        </FieldRow>
      )}
      {event.withCall && (
        <FieldRow icon={<SourceBrandIcon kind="teams" size={18} />}>
          <span className="px-1">Gets a Teams call</span>
        </FieldRow>
      )}
      {(event.locationName !== "" || Boolean(before?.locationName)) && (
        <FieldRow icon={<Icon name="pin" size="large" />}>
          <span className="px-1 [overflow-wrap:anywhere]">{event.locationName || "No place"}</span>
          <OldValue now={event.locationName} before={before?.locationName} />
        </FieldRow>
      )}
      <FieldRow icon={<Icon name="calendar" size="large" />}>
        <span className="px-1">{event.calendarName}</span>
      </FieldRow>
      {event.senders !== undefined && (
        <FieldRow icon={<Icon name="at" size="large" />}>
          <InviteSenderChoice
            choices={event.senders}
            chosenId={event.senderId}
            isLocked={props.isLocked}
            onChoose={props.onChooseSender}
          />
        </FieldRow>
      )}
      {losesNotes && (
        <FieldRow icon={<Icon name="text-lines" size="large" />}>
          <OldValue now={draft.closingText} before={before.notes} />
        </FieldRow>
      )}
    </div>
  );
}
