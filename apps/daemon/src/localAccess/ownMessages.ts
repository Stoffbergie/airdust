// @effect-diagnostics globalDate:off
import { TOOK_BACK_A_MESSAGE } from "../store/AgentActivity.ts";
import type { OwnMessage } from "../store/ownMessages.ts";
import { formatLocalIso } from "../store/ScopedItem.ts";
import { ArgumentError, readText } from "./callArguments.ts";
import type { Operation } from "./ScopeGuard.ts";

/** What a connection hears about an id that is not of something it wrote. */
export const NOT_YOURS = {
  ok: false,
  code: "notFound",
  message: "You wrote no message with that id. Use the id that writing it gave",
} as const;

const STATE_NOTES: Readonly<Record<OwnMessage["state"], string>> = {
  waiting: "It waits for the person to approve it",
  goingOut: "It has not gone out yet",
  sending: "It is on its way, or it is not certain yet that it arrived",
  sent: "It went out",
  held: "It did not go out. The person can see why in Airdust, under Unsent",
  discarded: "It was discarded and did not go out",
};

/** Why the invite of an event did not go out, in words the assistant can pass on. */
const EVENT_PROBLEMS: Readonly<Partial<Record<string, string>>> = {
  offline: "There is no connection. It goes out by itself once there is one",
  signed_out: "The person has to sign in to Teams again",
  sending_off: "Sending is turned off in Airdust",
  calendar_changes_off: "Calendar changes are turned off in Airdust",
  changed_since: "The event was changed in the meantime. Read it again with open",
  gone: "The event is no longer in the calendar",
  rate_limited: "Teams is busy. The person can try again in Airdust",
  over: "The event was over before it could go out",
  calendar: "Apple Calendar did not take this, so nothing changed there and nobody was invited",
  mail: "The event is in the calendar, but Apple Mail did not send the invite",
  no_access:
    "Its account or calendar was switched off in Airdust, or your access was taken away, so nobody was invited",
};

function describeProblem({ state, problem, isOutOfSight }: OwnMessage): string | undefined {
  if (isOutOfSight) {
    return "The chat did not show up in WhatsApp, so this number may not be on WhatsApp. Do not send it again before the person looked there";
  }
  if (problem === undefined) return undefined;
  if (problem === "offline" && state === "held") {
    return "There was no connection in time. The person can still send it in Airdust";
  }
  return EVENT_PROBLEMS[problem] ?? "It was refused";
}

function readOwnId(params: Record<string, unknown>): string {
  const id = readText(params, "id");
  if (id !== "") return id;
  throw new ArgumentError("Give the id of the message you wrote. You got it when you wrote that");
}

/** Says what became of a message that this connection wrote. */
export const showOwnMessage: Operation = (scoped, params) => {
  const message = scoped.messages.read(readOwnId(params));
  if (message === undefined) return NOT_YOURS;
  const { id, subject, state, goesOutAtMs, sentAtMs } = message;
  const isAhead = goesOutAtMs !== undefined && goesOutAtMs > Date.now();
  const goesOutAt = isAhead ? formatLocalIso(goesOutAtMs) : undefined;
  const sentAt = sentAtMs === undefined ? undefined : formatLocalIso(sentAtMs);
  return {
    ok: true,
    data: {
      id,
      subject,
      state,
      goesOutAt,
      sentAt,
      note: STATE_NOTES[state],
      reason: describeProblem(message),
      inCalendar: message.isInCalendar || undefined,
    },
  };
};

/** Takes back a message that this connection wrote, as long as nobody has it. */
export const withdrawOwnMessage: Operation = (scoped, params) => {
  const outcome = scoped.messages.withdraw(readOwnId(params));
  if (outcome === undefined) return NOT_YOURS;
  const { message, isWithdrawn } = outcome;
  const { id, subject, state } = message;
  if (!isWithdrawn) {
    const goingOut = message.isSentByAgent
      ? "The time to stop it is over, so it goes out as soon as it can"
      : "The person approved it, so only they can stop it";
    const whenQueued = message.isInCalendar
      ? "The event is in the calendar already, and its invites still go out"
      : goingOut;
    const reason = state === "goingOut" ? whenQueued : STATE_NOTES[state];
    return { ok: false, code: "invalid", message: `This cannot be taken back. ${reason}` };
  }
  const data = {
    id,
    subject,
    state: "withdrawn",
    note: "Nobody gets it. If an answer is still needed, leave a draft",
  };
  return { ok: true, data, use: { title: subject, description: TOOK_BACK_A_MESSAGE } };
};
