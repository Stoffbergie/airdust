import type { MeetingNowView } from "@airdust/contracts";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { findEventColor } from "../../lib/calendarColors.ts";
import { toDateKey } from "../../lib/calendarDates.ts";
import { isWritableCalendar } from "../../lib/calendarEventDraft.ts";
import { toEventSpan } from "../../lib/calendarEventTimes.ts";
import { openCallLobby } from "../../lib/callLobby.ts";
import { type EventRefusal, forgetRefusal, useEventRefusal } from "../../lib/event/eventChanges.ts";
import { MINUTE_MS, nameDay } from "../../lib/event/formTimes.ts";
import { describeFreeAgain, describeStart, nameOrganizer } from "../../lib/event/panelText.ts";
import type { EventFormContext } from "../../lib/event/useEventForm.ts";
import type { EventPanelView } from "../../lib/event/useEventPanel.ts";
import { useEventCall } from "../../lib/meetingCall.ts";
import { findMeetingPhase } from "../../lib/meetingTimes.ts";
import type { CalendarEventItem } from "../../lib/workspaceTypes.ts";
import { ClashLine } from "../ui/clash-line.tsx";
import { EventPanelFooter, type PanelAction } from "./EventPanelFooter.tsx";
import { TimeVerdictLine } from "./TimeVerdictLine.tsx";

const WARN_COLOR = "var(--flag)";
const ASKED_STATES = new Set(["waiting", "sending", "sent"]);

interface EndProps {
  readonly event: CalendarEventItem;
  readonly view: EventPanelView;
  readonly context: EventFormContext;
  readonly isBusy: boolean;
  /** Given while the panel asks whether to delete the event. */
  readonly question?: { readonly text: string; readonly label: string } | undefined;
  readonly onKeep: () => void;
  readonly onDelete: () => void;
  readonly onSave: () => void;
  readonly onAsk: () => void;
  /** Given for an event that is only in Airdust. */
  readonly homeless?: { readonly text: string; readonly action: PanelAction } | undefined;
}

const Dot = () => (
  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[var(--flag)]" />
);

function Verdict({ event, view, context }: EndProps) {
  if (view.verdict === undefined || (event.endAt < context.nowMs && !view.isMoved)) return null;
  const { accounts, visibility, useUtc } = context;
  const { hiddenAccountIds } = visibility;
  return (
    <TimeVerdictLine
      verdict={view.verdict}
      guests={0}
      isAllDay={view.form.times.isAllDay}
      useUtc={useUtc}
      colorOf={(other) => findEventColor(other, { accounts, hiddenAccountIds })}
    />
  );
}

function readJoin(
  event: CalendarEventItem,
  nowMs: number,
  call: MeetingNowView["call"],
): PanelAction | undefined {
  const url = findVideoCallUrl(event);
  if (url === undefined || findMeetingPhase(event, nowMs, call) === "over") return undefined;
  const minutes = (event.startAt - nowMs) / MINUTE_MS;
  const isEarly = minutes > 10 && minutes <= 60;
  return {
    label: isEarly ? "Join early" : "Join",
    onClick: () => openCallLobby({ eventId: event.id, title: event.title, joinUrl: url }),
  };
}

/** Where someone else was asked for another time, and has not said anything yet. */
function describeAsked({ event, view, context }: EndProps): string | undefined {
  const send = view.meeting?.lastSend;
  if (send?.proposedStartAt === undefined || !ASKED_STATES.has(send.state)) return undefined;
  const { todayKey } = view;
  const time = describeStart(send.proposedStartAt, event, { todayKey, useUtc: context.useUtc });
  const verb = send.state === "sent" ? "Asked" : "Asking";
  return `${verb} ${nameOrganizer(event) ?? "the organiser"} for ${time}`;
}

function CancelledEnd(props: EndProps) {
  const { event, view, context, isBusy } = props;
  const span = toEventSpan(event, context.useUtc);
  const isFree = span.endAt > context.nowMs && view.verdict?.kind === "free";
  const { todayKey } = view;
  const calendar = context.accounts.find(({ id }) => id === event.accountId);
  const canRemove = calendar === undefined || isWritableCalendar(calendar);
  return (
    <EventPanelFooter
      isBusy={isBusy}
      line={
        isFree ? (
          <ClashLine size="sm" label={describeFreeAgain(event, todayKey, context.useUtc)} />
        ) : (
          <Verdict {...props} />
        )
      }
      action={canRemove ? { label: "Remove", onClick: props.onDelete } : undefined}
    />
  );
}

function ChangedEnd(props: EndProps) {
  const { event, view, context, isBusy } = props;
  const { todayKey } = view;
  const time = view.form.times.isAllDay
    ? nameDay(toDateKey(view.form.times.startAt, context.useUtc), todayKey, "short")
    : describeStart(view.form.times.startAt, event, { todayKey, useUtc: context.useUtc });
  let action: PanelAction | undefined;
  if (view.canChange) {
    action = { label: "Save changes", onClick: props.onSave };
  } else if (view.canAnswer) {
    action = {
      label: `Ask ${nameOrganizer(event) ?? "the organiser"} for ${time}`,
      onClick: props.onAsk,
    };
  }
  return (
    <EventPanelFooter
      isBusy={isBusy}
      line={<Verdict {...props} />}
      back={{ label: "Undo", onClick: () => view.undo() }}
      action={action}
    />
  );
}

/** Says that the event was not moved or deleted, and why. It is back where it was. */
function RefusedEnd(props: EndProps & { readonly refusal: EventRefusal }) {
  const { event, refusal, isBusy, onKeep } = props;
  const { text, report } = refusal.notice;
  const close = () => {
    forgetRefusal(event.id);
    onKeep();
  };
  return (
    <EventPanelFooter
      isBusy={isBusy}
      line={
        <span role="status">
          <span className="text-danger">{refusal.title}. </span>
          {text}
        </span>
      }
      back={report && { label: "Report", onClick: report, isNotice: true }}
      action={{ label: "OK", onClick: close }}
    />
  );
}

/** The bottom of the panel: whether the time suits, and the one thing to do next. */
export function EventPanelEnd(props: EndProps) {
  const call = useEventCall(props.event);
  const { event, view, context, question, homeless, isBusy } = props;
  const refusal = useEventRefusal(event.id);
  const isAtRest = question === undefined && !view.hasChanges;
  if (refusal !== undefined && (isAtRest || refusal.title === "Not deleted"))
    return <RefusedEnd {...props} refusal={refusal} />;
  if (question !== undefined) {
    return (
      <EventPanelFooter
        isBusy={isBusy}
        line={
          <span className="flex items-center gap-3">
            <Dot />
            {question.text}
          </span>
        }
        back={{ label: "Keep", onClick: props.onKeep }}
        action={{ label: question.label, tone: "danger", onClick: props.onDelete }}
      />
    );
  }
  if (event.isCancelled) return <CancelledEnd {...props} />;
  if (view.hasChanges) return <ChangedEnd {...props} />;
  if (homeless !== undefined) {
    return (
      <EventPanelFooter
        isBusy={isBusy}
        line={<ClashLine size="sm" color={WARN_COLOR} label={homeless.text} />}
        action={homeless.action}
      />
    );
  }
  const asked = describeAsked(props);
  const join = readJoin(event, context.nowMs, call);
  if (join === undefined && asked === undefined && event.endAt < context.nowMs) return null;
  return (
    <EventPanelFooter
      isBusy={isBusy}
      line={asked === undefined ? <Verdict {...props} /> : <ClashLine size="sm" label={asked} />}
      action={join}
    />
  );
}
