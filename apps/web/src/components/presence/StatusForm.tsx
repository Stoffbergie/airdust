import { useState } from "react";

import type { OwnStatus } from "@airdust/contracts";

import { findNextHalfHour, toDayTime, toInstant } from "../../lib/dayTime.ts";
import {
  describeEnd,
  type DurationId,
  DURATIONS,
  findStatusEnd,
  setOwnStatus,
} from "../../lib/ownPresence.ts";
import { readTypedMoment } from "../../lib/typedTime.ts";
import type { Clock } from "../../lib/useClock.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { FieldInput } from "../ui/field-row.tsx";
import { SoftChoices } from "../ui/soft-choices.tsx";
import { StatusField } from "./StatusField.tsx";

/** What the owner is writing before it is shown to anyone. */
export type StatusDraft = Pick<OwnStatus, "emoji" | "text">;

type StatusEnd = { readonly endMs: number | undefined } | "unclear";

function readEnd(duration: DurationId, typed: string, clock: Clock): StatusEnd {
  if (duration !== "pick") return { endMs: findStatusEnd(duration, clock) };
  const nextHalfHour = findNextHalfHour(toDayTime(clock.nowMs, clock.useUtc));
  const moment = readTypedMoment(typed, clock, nextHalfHour);
  if (moment === undefined) return "unclear";
  const endMs = toInstant(moment, clock);
  return endMs > clock.nowMs ? { endMs } : "unclear";
}

function explainEnd(end: StatusEnd, clock: Clock): string {
  if (end === "unclear") return "Type when it ends, like “15:30” or “Friday 9am”.";
  if (end.endMs === undefined) return "You show as busy on every account until you clear it.";
  return `You show as busy on every account until ${describeEnd(end.endMs, clock)}. After that you are online again.`;
}

/** Asks for how long a status is, and shows it to everyone. */
export function StatusForm(props: {
  readonly draft: StatusDraft;
  readonly clock: Clock;
  readonly onChange: (draft: StatusDraft) => void;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}) {
  const { draft, clock } = props;
  const [duration, setDuration] = useState<DurationId>("1h");
  const [typed, setTyped] = useState("");
  const end = readEnd(duration, typed, clock);
  const text = draft.text.trim();
  const canSet = text !== "" && end !== "unclear";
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
      <StatusField {...draft} takesFocus onChange={props.onChange} />
      <h3 className="px-2.5 pt-3.5 pb-1 text-[12.5px] text-ink-muted">For how long</h3>
      <SoftChoices
        label="For how long"
        value={duration}
        options={DURATIONS}
        onChange={(id) => setDuration(DURATIONS.find((known) => known.id === id)?.id ?? "1h")}
      />
      {duration === "pick" && (
        <div className="mt-2 flex px-1">
          <FieldInput
            fill="soft"
            aria-label="When it ends"
            placeholder="Friday 9am"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      )}
      <p className="px-2.5 pt-3 text-[13px] leading-[19px] text-ink-muted" aria-live="polite">
        {explainEnd(end, clock)}
      </p>
      <div className="flex justify-end gap-1.5 pt-3.5">
        <ActionButton tone="ghost" onClick={props.onCancel}>
          Cancel
        </ActionButton>
        <ActionButton type="submit" disabled={!canSet}>
          Set status
        </ActionButton>
      </div>
    </form>
  );
}
