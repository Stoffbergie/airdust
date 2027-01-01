import type { OwnStatus } from "@airdust/contracts";

import { findNextHalfHour, toDayTime, toInstant } from "../../ui/behaviour/dayTime.ts";
import type { Clock } from "../../ui/behaviour/useClock.ts";
import { ActionButton } from "../../ui/controls/action-button.tsx";
import { SoftChoices } from "../../ui/controls/soft-choices.tsx";
import { FieldInput } from "../../ui/field-row.tsx";
import { readTypedMoment } from "../calendar/times/typedTime.ts";
import {
  describeEnd,
  type DurationId,
  DURATIONS,
  findStatusEnd,
  setOwnStatus,
} from "./ownPresence.ts";
import { StatusField } from "./StatusField.tsx";

/** What the owner is writing before it is shown to anyone. */
export interface StatusDraft {
  readonly emoji: string;
  readonly text: string;
  /** `keep` leaves the end as it was. */
  readonly duration: DurationId | "keep";
  readonly keptEndMs?: number | undefined;
  /** When it ends in the owner's words, for a time they pick. */
  readonly typedEnd: string;
}

const EMPTY_DRAFT: StatusDraft = { emoji: "🙂", text: "", duration: "1h", typedEnd: "" };

/** Starts from a status that is on, with the same end. */
export function draftFrom({ emoji, text, untilMs }: OwnStatus): StatusDraft {
  const duration = untilMs === undefined ? "open" : "keep";
  return { emoji, text, duration, keptEndMs: untilMs, typedEnd: "" };
}

type StatusEnd = { readonly endMs: number | undefined } | "unclear" | "over";

function readTypedEnd(typed: string, clock: Clock): StatusEnd {
  const now = toDayTime(clock.nowMs, clock.useUtc);
  const base = { dateKey: now.dateKey, minutes: findNextHalfHour(now).minutes };
  const moment = readTypedMoment(typed, clock, base);
  if (moment === undefined) return "unclear";
  const endMs = toInstant(moment, clock);
  return endMs > clock.nowMs ? { endMs } : "unclear";
}

function readEnd({ duration, keptEndMs, typedEnd }: StatusDraft, clock: Clock): StatusEnd {
  if (duration === "pick") return readTypedEnd(typedEnd, clock);
  if (duration === "keep") {
    const isOver = (keptEndMs ?? Infinity) <= clock.nowMs;
    return isOver ? "over" : { endMs: keptEndMs };
  }
  return { endMs: findStatusEnd(duration, clock) };
}

function explainEnd(end: StatusEnd, clock: Clock): string {
  if (end === "unclear") return "Type when it ends, like “15:30” or “Friday 9am”.";
  if (end === "over") return "That time is over. Choose how long it goes on.";
  if (end.endMs === undefined) return "You show as busy on every account until you clear it.";
  return `You show as busy on every account until ${describeEnd(end.endMs, clock)}. Then it clears by itself.`;
}

function StatusEndFields(props: {
  readonly draft: StatusDraft;
  readonly end: StatusEnd;
  readonly clock: Clock;
  readonly onChange: (draft: StatusDraft) => void;
}) {
  const { draft, clock, onChange } = props;
  const kept =
    draft.keptEndMs === undefined
      ? []
      : [{ id: "keep" as const, name: `Until ${describeEnd(draft.keptEndMs, clock)}` }];
  const options = [...kept, ...DURATIONS];
  return (
    <>
      <h3 className="px-2.5 pt-3.5 pb-1 text-[12.5px] text-ink-muted">For how long</h3>
      <SoftChoices
        label="For how long"
        value={draft.duration}
        options={options}
        onChange={(id) => {
          const duration = options.find((option) => option.id === id)?.id ?? "1h";
          onChange({ ...draft, duration });
        }}
      />
      {draft.duration === "pick" && (
        <div className="mt-2 flex px-1">
          <FieldInput
            fill="soft"
            aria-label="When it ends"
            placeholder="Friday 9am"
            autoComplete="off"
            value={draft.typedEnd}
            onChange={(event) => onChange({ ...draft, typedEnd: event.target.value })}
          />
        </div>
      )}
      <p className="px-2.5 pt-3 text-[13px] leading-[19px] text-ink-muted" aria-live="polite">
        {explainEnd(props.end, clock)}
      </p>
    </>
  );
}

/**
 * Asks what the owner is up to and for how long, and shows it to everyone. The rest of the form
 * comes with the first word, around the same field, so that typing goes on.
 */
export function StatusForm(props: {
  readonly draft: StatusDraft | undefined;
  readonly takesFocus: boolean;
  readonly clock: Clock;
  readonly onChange: (draft: StatusDraft) => void;
  readonly onDone: () => void;
}) {
  const { draft = EMPTY_DRAFT, clock, onChange } = props;
  const end = readEnd(draft, clock);
  const text = draft.text.trim();
  const canSet = text !== "" && typeof end !== "string";
  const setStatus = async () => {
    if (!canSet) return;
    const isSet = await setOwnStatus({ emoji: draft.emoji, text, untilMs: end.endMs });
    if (isSet) props.onDone();
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void setStatus();
      }}
    >
      <StatusField
        emoji={draft.emoji}
        text={draft.text}
        takesFocus={props.takesFocus}
        onChange={(next) => onChange({ ...draft, ...next })}
      />
      {props.draft !== undefined && (
        <>
          <StatusEndFields draft={draft} end={end} clock={clock} onChange={onChange} />
          <div className="flex justify-end gap-1.5 pt-3.5">
            <ActionButton tone="ghost" onClick={props.onDone}>
              Cancel
            </ActionButton>
            <ActionButton type="submit" disabled={!canSet}>
              Set status
            </ActionButton>
          </div>
        </>
      )}
    </form>
  );
}
