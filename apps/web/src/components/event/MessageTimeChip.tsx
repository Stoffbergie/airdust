import { type ReactNode, useContext, useState } from "react";
import { createPortal } from "react-dom";

import type { ChatSourceId } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";
import type { MessageTime } from "@airdust/shared/messageTimes";

import { ChatMessageContext, ChatPersonContext } from "../../lib/chatPersonContext.ts";
import { type EventFormApp, EventFormAppContext } from "../../lib/event/eventFormApp.ts";
import { useMessageEvents } from "../../lib/event/messageEvents.ts";
import {
  startMessagePlan,
  toPlanTimes,
  toSaidTime,
  writeNotes,
} from "../../lib/event/messagePlan.ts";
import { useEventChanges } from "../../lib/event/useEventChanges.ts";
import { type PlanFailure, usePlanFailure } from "../../lib/event/usePlanFailure.ts";
import { usePlanSteps } from "../../lib/event/usePlanSteps.ts";
import type { ChatEntry } from "../../lib/workspaceTypes.ts";
import { AllowCalendarChanges } from "../AllowCalendarChanges.tsx";
import { PopPanel } from "../ui/pop-panel.tsx";
import { AddedEventPeek } from "./AddedEventPeek.tsx";
import { NewEventPeek } from "./NewEventPeek.tsx";
import { TimeButton } from "./TimeButton.tsx";

interface PlanProps {
  readonly time: MessageTime;
  readonly msg: ChatEntry;
  readonly app: EventFormApp;
  readonly source: ChatSourceId;
  readonly accountId: string;
}

/** Offers the plan as a new event, once Airdust may change the calendar. */
function PlanPeek(
  props: PlanProps & {
    readonly steps: ReturnType<typeof usePlanSteps>;
    /** Whether it is known by now that no event was made from it yet. */
    readonly hasLooked: boolean;
    readonly onClose: () => void;
  },
) {
  const { msg, app, source, steps, onClose } = props;
  if (!props.hasLooked) return <div className="h-[260px]" />;
  if (!app.canWrite) {
    return (
      <div className="flex flex-col items-start gap-3.5 text-[14px] leading-5 text-ink-secondary">
        <AllowCalendarChanges onAllow={app.onAllowWriteback} onCancel={onClose} />
      </div>
    );
  }
  return (
    <NewEventPeek
      target={steps.draft ?? startMessagePlan({ ...props, context: app.context })}
      context={app.context}
      messageNotes={writeNotes(msg, source, app.context.useUtc)}
      onMore={(form) => {
        onClose();
        steps.openLarge(form);
      }}
      onAdd={(form, view) => {
        onClose();
        void steps.add(form, view);
      }}
    />
  );
}

const FAILURE_BUTTON =
  "ml-2.5 cursor-pointer font-semibold text-ink underline-offset-2 hover:underline";

function FailureLine({ failure }: { readonly failure: PlanFailure }) {
  const { text, report } = failure.notice;
  return (
    <p role="status" className="text-[13px] leading-[18px] text-ink-secondary">
      <span className={report === undefined ? "" : "text-danger"}>{text}</span>
      <button type="button" onClick={failure.retry} className={FAILURE_BUTTON}>
        Try again
      </button>
      {report !== undefined && (
        <button type="button" data-notice-action onClick={report} className={FAILURE_BUTTON}>
          Report
        </button>
      )}
    </p>
  );
}

function PlanChip(props: PlanProps & { readonly children: ReactNode }) {
  const { msg, time, app } = props;
  const { channelId, revision, onOpenCalendarEvent } = useContext(ChatPersonContext);
  const { events, reload } = useMessageEvents(channelId, revision);
  const [isOpen, setIsOpen] = useState(false);
  const problem = usePlanFailure();
  const saidTime = toSaidTime(time);
  const { startAt } = toPlanTimes(time, app.context.useUtc);
  const kept = events?.find(
    (event) =>
      event.messageId === msg.id &&
      (event.saidTime === undefined ? event.startAt === startAt : event.saidTime === saidTime),
  );
  const steps = usePlanSteps({ reload, app, problem, keptId: kept?.eventId });
  const { eventId } = steps;
  const changes = useEventChanges({ eventId, useUtc: app.context.useUtc, problem });
  const isPast = startAt <= app.context.nowMs;
  const isInUse = isOpen || steps.step !== undefined || steps.draft !== undefined;
  if (isPast && eventId === undefined && !isInUse) return props.children;

  const close = () => setIsOpen(false);
  const { failure } = problem;
  const failureLine = failure && <FailureLine failure={failure} />;
  return (
    <>
      <PopPanel
        label={eventId === undefined ? "New event" : "Event"}
        className="w-[444px] max-w-[calc(100vw-16px)] px-[18px] pt-4 pb-3.5"
        isOpen={isOpen}
        onOpenChange={(next) => {
          setIsOpen(next);
          if (events === undefined) void reload();
        }}
        trigger={
          <TimeButton
            time={time}
            isAdded={eventId !== undefined}
            step={steps.step}
            disabled={steps.step !== undefined}
          >
            {props.children}
          </TimeButton>
        }
      >
        {eventId === undefined ? (
          <PlanPeek {...props} steps={steps} hasLooked={events !== undefined} onClose={close} />
        ) : (
          <AddedEventPeek
            eventId={eventId}
            context={app.context}
            canWrite={app.canWrite}
            unsaved={changes.unsaved}
            failure={failureLine}
            onChange={(change) => changes.save(eventId, change)}
            onOpenInCalendar={() => {
              close();
              onOpenCalendarEvent?.(eventId);
            }}
            onDelete={() => {
              close();
              void steps.remove(changes.findLatestId(eventId));
            }}
          />
        )}
      </PopPanel>
      {failure && !(isOpen && eventId !== undefined) && createPortal(failureLine, failure.shownIn)}
    </>
  );
}

/** A day and time in a message. It opens as a new event, or as the event that was made from it. */
export function MessageTimeChip(props: {
  readonly time: MessageTime;
  readonly children: ReactNode;
}) {
  const msg = useContext(ChatMessageContext);
  const app = useContext(EventFormAppContext);
  const { accountId } = useContext(ChatPersonContext);
  const source = accountId?.split(":")[0];
  if (msg === undefined || app === undefined || accountId === undefined) return props.children;
  if (!isChatSource(source) || msg.delivery !== undefined) return props.children;
  return <PlanChip {...props} msg={msg} app={app} source={source} accountId={accountId} />;
}
