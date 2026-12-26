import type { ReactNode } from "react";

import { findEventColor } from "../lib/calendarColors.ts";
import { findClashAt, measureMinutes, toStartAt } from "../lib/meetingAsk.ts";
import type { MeetingDraft } from "../lib/meetingDraft.ts";
import { describeClash, formatHourOfDay } from "../lib/meetingTimes.ts";
import type { RsvpHorizonView } from "../lib/workspaceTypes.ts";
import { AskOrganizerCard } from "./AskOrganizerCard.tsx";
import type { MeetingDayProps } from "./MeetingDayLine.tsx";
import { ClashLine } from "./ui/clash-line.tsx";

interface MeetingQuestionProps extends MeetingDayProps {
  readonly target: RsvpHorizonView["laneBlocks"][number];
  readonly route: NonNullable<RsvpHorizonView["askRoute"]>;
  readonly draft: MeetingDraft;
  /** The time to ask for instead, once the meeting itself has another time. */
  readonly nextHour: number | undefined;
  readonly takesFocus: boolean;
  readonly onUpdate: (
    patch: Pick<Partial<MeetingDraft>, "text" | "withSignature" | "routeId">,
  ) => void;
  readonly onPickAgain: (hour: number) => void;
  readonly onSent: () => void;
  readonly onRefused: () => void;
  readonly onCancel: () => void;
}

/** Says what must be settled before the question can go out, when that is something. */
function findBlocker(props: MeetingQuestionProps, startAt: number): ReactNode {
  const { horizon, clock, draft, route, nextHour } = props;
  if (horizon.startAt <= clock.nowMs) {
    return <ClashLine size="sm" color="var(--overlap)" label="The meeting has started" />;
  }
  if (draft.meetingStartAt !== horizon.startAt) {
    const wayOut = nextHour !== undefined && {
      label: `Ask for ${formatHourOfDay(nextHour)}`,
      onClick: () => props.onPickAgain(nextHour),
    };
    return (
      <ClashLine
        size="sm"
        color="var(--overlap)"
        label="The meeting moved. Pick a time again"
        wayOut={wayOut || undefined}
      />
    );
  }
  if (draft.routeId !== route.id) {
    return (
      <ClashLine
        size="sm"
        color="var(--overlap)"
        label="This now goes from"
        name={route.from}
        wayOut={{
          label: "Use this address",
          onClick: () => {
            props.onUpdate({ routeId: route.id, withSignature: undefined });
            props.onRefused();
          },
        }}
      />
    );
  }
  if (startAt > clock.nowMs) return undefined;
  const label = `${formatHourOfDay(draft.hour)} has passed`;
  return <ClashLine size="sm" color="var(--overlap)" label={label} />;
}

/** Says when the reader is no longer free at the time that was picked. */
function PickedTimeClash({ horizon, calendars, draft }: MeetingQuestionProps) {
  const { hour } = draft;
  const clash = findClashAt(horizon, hour);
  if (clash === undefined) return null;
  const endHour = hour + measureMinutes(horizon) / 60;
  return (
    <ClashLine
      size="sm"
      color={findEventColor(clash, calendars)}
      {...describeClash(clash, { startHour: hour, endHour }, "ahead")}
    />
  );
}

/** The question for the time that was picked, and what became of the meeting since. */
export function MeetingQuestion(props: MeetingQuestionProps) {
  const { horizon, target, route, draft, askActions } = props;
  const startAt = toStartAt(horizon, target.startHour, draft.hour);
  const blocker = findBlocker(props, startAt);
  const send = async (withSignature: boolean | undefined) => {
    const wasTaken = await askActions.onAsk({
      sendId: draft.sendId,
      inviteId: horizon.inviteId,
      routeId: route.id,
      meetingStartAt: horizon.startAt,
      organizerEmail: horizon.organizerEmail,
      startAt,
      subject: `Another time for ${horizon.title}?`,
      body: draft.text,
      withSignature,
    });
    if (wasTaken) props.onSent();
    else props.onRefused();
  };
  return (
    <AskOrganizerCard
      route={route}
      organizerName={horizon.organizerName ?? horizon.organizerEmail ?? ""}
      draft={draft}
      takesFocus={props.takesFocus}
      allowSend={askActions.allowSend}
      isBlocked={blocker !== undefined}
      notice={blocker ?? <PickedTimeClash {...props} />}
      onUpdate={props.onUpdate}
      onSend={send}
      onCancel={props.onCancel}
    />
  );
}
