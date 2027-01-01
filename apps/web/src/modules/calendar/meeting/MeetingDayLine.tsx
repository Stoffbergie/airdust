import type { Clock } from "../../../ui/behaviour/useClock.ts";
import { ClashLine } from "../../../ui/clash-line.tsx";
import type { MeetingQuestion } from "../../../workspace/workspaceActionHelpers.ts";
import type { RsvpHorizonView, RsvpStatus } from "../../../workspace/workspaceTypes.ts";
import { findEventColor, type ShownCalendars } from "../views/calendarColors.ts";
import {
  describeAsk,
  findClashAt,
  isAskUnderWay,
  nameAskedTime,
  nameOrganizer,
  toEndHour,
  toHour,
  toStartAt,
} from "./meetingAsk.ts";
import { describeClash, formatHourOfDay, type MeetingPhase } from "./meetingTimes.ts";

type LaneBlock = RsvpHorizonView["laneBlocks"][number];

/** Sends a question to the organiser, and takes it back. */
export interface AskActions {
  readonly allowSend: boolean;
  readonly onAsk: (question: MeetingQuestion) => Promise<boolean>;
  readonly onTakeBackAsk: (inviteId: string, outboxId: string) => Promise<void>;
}

export interface MeetingDayProps {
  readonly horizon: RsvpHorizonView;
  readonly clock: Clock;
  readonly phase: MeetingPhase;
  readonly calendars: ShownCalendars;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly askActions: AskActions;
}

function AskedLine(props: {
  readonly horizon: RsvpHorizonView;
  readonly ask: NonNullable<RsvpHorizonView["ask"]>;
  readonly time: string;
  readonly allowSend: boolean;
  readonly onTakeBack: () => void;
}) {
  const { ask, time, allowSend, onTakeBack } = props;
  const canTakeBack = ask.state === "waiting" || ask.state === "held";
  return (
    <ClashLine
      color={isAskUnderWay(ask) ? undefined : "var(--overlap)"}
      label={describeAsk(ask.state, { name: nameOrganizer(props.horizon), time, allowSend })}
      wayOut={canTakeBack ? { label: "Cancel", onClick: onTakeBack } : undefined}
    />
  );
}

interface MeetingDayLineProps extends MeetingDayProps {
  readonly target: LaneBlock;
  readonly nowHour: number;
  /** Where the person moved the meeting to, to see how that would be. */
  readonly movedTo: number | undefined;
  /** The free time to ask for when the person has not picked one. */
  readonly freeHour: number | undefined;
  readonly onStartAsking: (hour: number) => void;
  /** Called once a question or a proposal was taken back. */
  readonly onTakenBack: () => void;
}

/** The one line under the strip: how the picked time fits, what was asked, or what clashes. */
export function MeetingDayLine(props: MeetingDayLineProps) {
  const { horizon, target, movedTo, freeHour, askActions } = props;
  const askFor = (hour: number | undefined) => {
    if (hour === undefined || horizon.askRoute === undefined) return undefined;
    const startAt = toStartAt(horizon, hour, props.clock);
    if (startAt <= props.clock.nowMs) return undefined;
    const shown = toHour(horizon, startAt, props.clock.useUtc);
    if (Math.round(shown * 60) === Math.round(target.startHour * 60)) return undefined;
    return {
      label: `Ask ${nameOrganizer(horizon)} for ${formatHourOfDay(shown)}`,
      onClick: () => props.onStartAsking(shown),
    };
  };
  const { ask } = horizon;
  if (movedTo === undefined && ask !== undefined) {
    return (
      <AskedLine
        horizon={horizon}
        ask={ask}
        time={nameAskedTime(ask, horizon, props.clock.useUtc)}
        allowSend={askActions.allowSend}
        onTakeBack={() =>
          void askActions.onTakeBackAsk(horizon.inviteId, ask.outboxId).then(props.onTakenBack)
        }
      />
    );
  }
  if (movedTo === undefined && props.rsvpStatus === "proposed") {
    return (
      <ClashLine
        label={`Proposed ${horizon.proposedSlotLabel ?? "another time"}`}
        wayOut={{
          label: "Undo",
          onClick: () => {
            props.onChangeRsvp("pending");
            props.onTakenBack();
          },
        }}
      />
    );
  }
  const startHour = movedTo ?? target.startHour;
  const clash = movedTo === undefined ? horizon.clash : findClashAt(horizon, movedTo, props.clock);
  if (clash === undefined) {
    if (movedTo === undefined) return null;
    return <ClashLine label="You’re free then" wayOut={askFor(movedTo)} />;
  }
  const endHour = toEndHour(horizon, startHour, props.clock);
  return (
    <ClashLine
      color={findEventColor(clash, props.calendars)}
      {...describeClash(
        clash,
        { startHour, endHour },
        movedTo === undefined ? props.phase : "ahead",
      )}
      wayOut={askFor(freeHour)}
    />
  );
}
