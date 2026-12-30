import type { MeetingAnswer, MeetingSendView } from "@airdust/contracts";

import type { MeetingAnswerControl } from "../lib/useMeetingAnswer.ts";
import type { RsvpHorizonView, RsvpStatus } from "../lib/workspaceTypes.ts";

const CHOICES = [
  { status: "accepted", label: "I’m going" },
  { status: "maybe", label: "Maybe" },
  { status: "declined", label: "Can’t" },
] as const;

const ANSWER_CLASS =
  "airdust-press h-9 cursor-pointer rounded-[10px] px-[13px] text-[14px] font-medium whitespace-nowrap disabled:cursor-default disabled:opacity-50";

const UNSETTLED_STATES = new Set<MeetingSendView["state"]>(["failed", "held"]);

type AnswerMode = "choices" | "calendar" | "none";

function resolveAnswerMode(
  horizon: RsvpHorizonView,
  isLive: boolean,
  { meeting }: MeetingAnswerControl,
  mayAnswerInCalendar: boolean,
): AnswerMode {
  if (!isLive) {
    if (horizon.rsvpCapability === "calendar_handoff") return "calendar";
    return horizon.rsvpCapability === "teams_native" ? "choices" : "none";
  }
  const goesOut = meeting?.teamsAccountId !== undefined || mayAnswerInCalendar;
  if (meeting?.canAnswer === true && goesOut) return "choices";
  return horizon.rsvpCapability === "calendar_handoff" ? "calendar" : "none";
}

function findLastAnswer(control: MeetingAnswerControl): MeetingSendView | undefined {
  const send = control.meeting?.lastSend;
  return send?.kind === "answer" ? send : undefined;
}

function pickLiveAnswer(
  choice: MeetingAnswer,
  isChosen: boolean,
  lastAnswer: MeetingSendView | undefined,
  control: MeetingAnswerControl,
): void {
  if (lastAnswer?.state === "waiting") {
    if (lastAnswer.answer === choice) {
      control.takeBack(lastAnswer.outboxId);
    } else {
      control.answer(choice, lastAnswer.outboxId);
    }
    return;
  }
  const isUnsettled = lastAnswer !== undefined && UNSETTLED_STATES.has(lastAnswer.state);
  if (isChosen && !isUnsettled) return;
  control.answer(choice);
}

function AnswerNote({ text }: { readonly text: string }) {
  return <span className="text-[12px] leading-4 text-ink-muted">{text}</span>;
}

/** Answer controls for a meeting invite: in place when Airdust can send it, else in Calendar. */
export function MeetingAnswers(props: {
  readonly horizon: RsvpHorizonView;
  readonly isLive: boolean;
  readonly rsvpStatus: RsvpStatus;
  readonly control: MeetingAnswerControl;
  /** Whether sending and calendar changes are on, which an answer without Teams needs. */
  readonly mayAnswerInCalendar: boolean;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
}) {
  const { horizon, isLive, rsvpStatus, control } = props;
  const mode = resolveAnswerMode(horizon, isLive, control, props.mayAnswerInCalendar);
  if (mode === "none") return null;
  if (mode === "calendar") {
    return (
      <button
        type="button"
        onClick={() => void props.onAnswerInCalendar(horizon.eventId)}
        className={`${ANSWER_CLASS} bg-ink/7 text-ink hover:bg-soft-strong`}
      >
        Answer in Calendar
      </button>
    );
  }
  const lastAnswer = isLive ? findLastAnswer(control) : undefined;
  const isLocked =
    isLive &&
    (control.isBusy || lastAnswer?.state === "sending" || lastAnswer?.state === "uncertain");
  const isPendingSend = lastAnswer?.state === "waiting" || lastAnswer?.state === "sending";
  const meeting = isLive ? control.meeting : undefined;
  const knownStatus = meeting?.isAnswerUnknown === true ? undefined : rsvpStatus;
  const activeStatus = isPendingSend ? (lastAnswer.answer ?? knownStatus) : knownStatus;
  const isForSeries = meeting?.isAnswerForSeries === true;

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <div
        role="group"
        aria-label={isForSeries ? "Your answer for the whole series" : "Your answer"}
        className="flex shrink-0 gap-1"
      >
        {CHOICES.map((choice) => {
          const isChosen = activeStatus === choice.status;
          return (
            <button
              key={choice.status}
              type="button"
              disabled={isLocked}
              aria-pressed={isChosen}
              onClick={() => {
                if (!isLive) props.onChangeRsvp(isChosen ? "pending" : choice.status);
                else pickLiveAnswer(choice.status, isChosen, lastAnswer, control);
              }}
              className={`${ANSWER_CLASS} ${
                isChosen
                  ? "bg-ink/7 font-semibold text-ink"
                  : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
              }`}
            >
              {choice.label}
            </button>
          );
        })}
      </div>
      {isForSeries && <AnswerNote text="Answers whole series" />}
      {activeStatus === undefined && <AnswerNote text="Your answer is not known" />}
    </div>
  );
}
