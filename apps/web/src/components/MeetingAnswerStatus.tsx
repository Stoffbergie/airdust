import type { MeetingAnswer, MeetingProblem, MeetingSendView } from "@airdust/contracts";

import type { MeetingAnswerControl } from "../lib/useMeetingAnswer.ts";

const CHOICE_NAMES: Readonly<Record<MeetingAnswer, string>> = {
  accepted: "I’m going",
  maybe: "Maybe",
  declined: "Can’t",
};

const PROBLEM_REASON: Readonly<Record<MeetingProblem, string>> = {
  offline: "you are offline",
  signed_out: "sign in to Teams again",
  rate_limited: "Teams asked to wait",
  sending_off: "sending is off",
  calendar_changes_off: "calendar changes are off",
  not_found: "could not find this meeting in Teams",
  not_arrived: "Teams did not record it",
  changed_since: "the event was changed in the meantime",
  gone: "it is no longer in your calendar",
  over: "this meeting has already ended",
  not_organizer: "could not send through Teams",
  refused: "Teams refused it",
  calendar: "Apple Calendar did not save it",
  mail: "Apple Mail did not send it",
  no_access: "this account is switched off",
};

const RETRY_LABELS: Partial<Readonly<Record<MeetingSendView["state"], string>>> = {
  held: "Send now",
  uncertain: "Check and resend",
  failed: "Try again",
};

const ERROR_STATES = new Set<MeetingSendView["state"]>(["failed", "held", "uncertain"]);
const TAKE_BACK_LABELS: Partial<Readonly<Record<MeetingSendView["state"], string>>> = {
  waiting: "Undo",
  held: "Undo",
  failed: "Undo",
  uncertain: "Dismiss",
};
const NO_RETRY_PROBLEMS = new Set<MeetingProblem>(["not_found", "over"]);

const STATUS_BUTTON_CLASS =
  "airdust-press h-7 shrink-0 cursor-pointer rounded-full bg-ink/7 px-[11px] text-[12.5px] font-semibold whitespace-nowrap text-ink hover:bg-soft-strong disabled:cursor-default disabled:opacity-50";

interface StatusSummary {
  readonly message: string;
  readonly isError: boolean;
  readonly outboxId: string | undefined;
  readonly retryLabel: string | undefined;
  readonly takeBackLabel: string | undefined;
}

function formatQueuedAnswer(send: MeetingSendView): string {
  const choice = send.answer === undefined ? "your answer" : `“${CHOICE_NAMES[send.answer]}”`;
  return send.isForSeries === true ? `${choice} for the series` : choice;
}

function describeSendStatus(send: MeetingSendView): string {
  const answer = formatQueuedAnswer(send);
  if (send.state === "waiting") {
    return send.problem === "offline"
      ? `Waiting to send ${answer} while offline`
      : `Sending ${answer}…`;
  }
  if (send.state === "sending") return `Sending ${answer}…`;
  if (send.state === "held") return `Not sent ${answer}, sending is off`;
  if (send.state === "uncertain") {
    const target = send.isOnlyInCalendar === true ? "your calendar" : "Teams";
    return `Could not confirm whether ${target} got ${answer}`;
  }
  if (send.problem === undefined) return `Could not send ${answer}`;
  return `Could not send ${answer}: ${PROBLEM_REASON[send.problem]}`;
}

function resolveRetryLabel(
  send: MeetingSendView | undefined,
  canAnswer: boolean,
): string | undefined {
  if (send === undefined || !canAnswer) return undefined;
  if (send.problem !== undefined && NO_RETRY_PROBLEMS.has(send.problem)) return undefined;
  return RETRY_LABELS[send.state];
}

function summarizeStatus(control: MeetingAnswerControl): StatusSummary | undefined {
  const send = control.meeting?.lastSend;
  const unsettled = send?.kind === "answer" && send.state !== "sent" ? send : undefined;
  if (control.failure === undefined && unsettled === undefined) return undefined;
  const canAnswer = control.meeting?.canAnswer === true;
  return {
    message:
      control.failure?.text ?? (unsettled === undefined ? "" : describeSendStatus(unsettled)),
    isError:
      control.failure !== undefined ||
      (unsettled !== undefined && ERROR_STATES.has(unsettled.state)),
    outboxId: unsettled?.outboxId,
    retryLabel: resolveRetryLabel(unsettled, canAnswer),
    takeBackLabel: unsettled === undefined ? undefined : TAKE_BACK_LABELS[unsettled.state],
  };
}

/** Inline status, undo, retry, and Calendar fallback while a live meeting answer is unsettled. */
export function MeetingAnswerStatus(props: {
  readonly eventId: string;
  readonly isLive: boolean;
  readonly control: MeetingAnswerControl;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
}) {
  if (!props.isLive) return null;
  const status = summarizeStatus(props.control);
  if (status === undefined) return null;
  const { outboxId, retryLabel, takeBackLabel } = status;
  const report = props.control.failure?.report;

  return (
    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] leading-[18px] text-ink">
      <span className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ background: status.isError ? "var(--overlap)" : "var(--ok)" }}
        />
        <span role="status" className="min-w-0 [overflow-wrap:anywhere]">
          {status.message}
        </span>
      </span>
      {outboxId !== undefined && retryLabel !== undefined && (
        <button
          type="button"
          disabled={props.control.isBusy}
          onClick={() => props.control.sendAgain(outboxId)}
          className={STATUS_BUTTON_CLASS}
        >
          {retryLabel}
        </button>
      )}
      {outboxId !== undefined && takeBackLabel !== undefined && (
        <button
          type="button"
          disabled={props.control.isBusy}
          onClick={() => props.control.takeBack(outboxId)}
          className={STATUS_BUTTON_CLASS}
        >
          {takeBackLabel}
        </button>
      )}
      {report !== undefined && (
        <button type="button" data-notice-action onClick={report} className={STATUS_BUTTON_CLASS}>
          Report
        </button>
      )}
      {status.isError && (
        <button
          type="button"
          onClick={() => void props.onAnswerInCalendar(props.eventId)}
          className={STATUS_BUTTON_CLASS}
        >
          Answer in Calendar
        </button>
      )}
    </div>
  );
}
