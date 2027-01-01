import { type ReactNode, useState } from "react";

import { formatClock } from "@airdust/shared/inbox/inboxTime";

import { ClashLine } from "../../../ui/clash-line.tsx";
import type { RsvpHorizonView } from "../../../workspace/workspaceTypes.ts";
import { findEventColor } from "../views/calendarColors.ts";
import { AskOrganizerCard } from "./AskOrganizerCard.tsx";
import { findClashAt, toEndHour, toHour } from "./meetingAsk.ts";
import type { MeetingDayProps } from "./MeetingDayLine.tsx";
import { describeOldWords, type MeetingDraft } from "./meetingDraft.ts";
import { describeClash, formatHourOfDay } from "./meetingTimes.ts";

const ROUTE_CHANGES = {
  mail: "This now goes by mail from",
  teams: "This now goes in Teams from",
  slack: "This now goes in Slack from",
} as const;

interface MeetingQuestionProps extends MeetingDayProps {
  readonly route: NonNullable<RsvpHorizonView["askRoute"]>;
  readonly draft: MeetingDraft;
  /** Whether the strip can still be used to pick another time. */
  readonly canPickAgain: boolean;
  /** The time to ask for instead, once the meeting moved or the picked time has passed. */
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

/** Says why another time is needed, and offers one in the same words. */
function PickAgainLine(props: MeetingQuestionProps & { readonly reason: string }) {
  const { reason, canPickAgain, nextHour, onPickAgain } = props;
  const wayOut =
    nextHour === undefined
      ? undefined
      : { label: `Ask for ${formatHourOfDay(nextHour)}`, onClick: () => onPickAgain(nextHour) };
  return (
    <ClashLine
      size="sm"
      color="var(--overlap)"
      label={canPickAgain ? `${reason}. Pick a time again` : reason}
      wayOut={wayOut}
    />
  );
}

/** Says what must be settled before the question can go out, when that is something. */
function findBlocker(props: MeetingQuestionProps): ReactNode {
  const { horizon, clock, draft, route } = props;
  if (horizon.startAt <= clock.nowMs) {
    return <ClashLine size="sm" color="var(--overlap)" label="The meeting has started" />;
  }
  if (draft.meetingStartAt !== horizon.startAt) {
    return <PickAgainLine {...props} reason="The meeting moved" />;
  }
  if (draft.startAt <= 0) {
    return <PickAgainLine {...props} reason="This question has no saved time" />;
  }
  if (draft.startAt <= clock.nowMs) {
    const time = formatClock(draft.startAt, clock.useUtc);
    return <PickAgainLine {...props} reason={`${time} has passed`} />;
  }
  const draftHour = toHour(horizon, draft.startAt, clock.useUtc);
  if (draftHour < horizon.windowStartHour || draftHour >= horizon.windowEndHour) {
    return <PickAgainLine {...props} reason="The time zone changed" />;
  }
  if (draft.routeId !== route.id) {
    return (
      <ClashLine
        size="sm"
        color="var(--overlap)"
        label={ROUTE_CHANGES[route.kind]}
        name={route.from}
        wayOut={{
          label: "Use this",
          onClick: () => {
            props.onUpdate({ routeId: route.id, withSignature: undefined });
            props.onRefused();
          },
        }}
      />
    );
  }
  return undefined;
}

/** Says when the reader is no longer free at the time that was picked. */
function PickedTimeClash({ horizon, clock, calendars, draft }: MeetingQuestionProps) {
  const hour = toHour(horizon, draft.startAt, clock.useUtc);
  const clash = findClashAt(horizon, hour, clock);
  if (clash === undefined) return null;
  const endHour = toEndHour(horizon, hour, clock);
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
  const { horizon, route, draft, askActions } = props;
  const [isSending, setIsSending] = useState(false);
  const blocker = isSending ? undefined : findBlocker(props);
  const oldWords = describeOldWords(draft);
  const send = async (withSignature: boolean | undefined) => {
    setIsSending(true);
    try {
      const wasTaken = await askActions.onAsk({
        sendId: draft.sendId,
        inviteId: horizon.inviteId,
        routeId: route.id,
        meetingStartAt: horizon.startAt,
        organizerEmail: horizon.organizerEmail,
        startAt: draft.startAt,
        subject: `Another time for ${horizon.title}?`,
        body: draft.text,
        withSignature,
      });
      if (wasTaken) props.onSent();
      else props.onRefused();
    } finally {
      setIsSending(false);
    }
  };
  return (
    <AskOrganizerCard
      route={route}
      organizerName={horizon.organizerName ?? horizon.organizerEmail ?? ""}
      draft={draft}
      takesFocus={props.takesFocus}
      allowSend={askActions.allowSend}
      isBlocked={blocker !== undefined}
      notice={
        isSending
          ? undefined
          : (blocker ?? (
              <>
                {oldWords !== undefined && (
                  <ClashLine size="sm" color="var(--overlap)" label={oldWords} />
                )}
                <PickedTimeClash {...props} />
              </>
            ))
      }
      onUpdate={props.onUpdate}
      onSend={send}
      onCancel={props.onCancel}
    />
  );
}
