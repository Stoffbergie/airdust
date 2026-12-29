// @effect-diagnostics globalDate:off
import { TOOK_BACK_A_MESSAGE } from "../store/AgentActivity.ts";
import type { OwnMessage } from "../store/ownMessages.ts";
import { formatLocalIso } from "../store/ScopedItem.ts";
import { ArgumentError, readText } from "./callArguments.ts";
import type { Operation } from "./ScopeGuard.ts";

const NOT_YOURS = {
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

function readOwnId(params: Record<string, unknown>): string {
  const id = readText(params, "id");
  if (id !== "") return id;
  throw new ArgumentError(
    "Give the id of the message you wrote. draft_reply, draft_message and send_reply gave it",
  );
}

/** Says what became of a message that this connection wrote. */
export const showOwnMessage: Operation = (scoped, params) => {
  const message = scoped.messages.read(readOwnId(params));
  if (message === undefined) return NOT_YOURS;
  const { id, subject, state, goesOutAtMs, sentAtMs } = message;
  const isAhead = goesOutAtMs !== undefined && goesOutAtMs > Date.now();
  const goesOutAt = isAhead ? formatLocalIso(goesOutAtMs) : undefined;
  const sentAt = sentAtMs === undefined ? undefined : formatLocalIso(sentAtMs);
  return { ok: true, data: { id, subject, state, goesOutAt, sentAt, note: STATE_NOTES[state] } };
};

/** Takes back a message that this connection wrote, as long as nobody has it. */
export const withdrawOwnMessage: Operation = (scoped, params) => {
  const outcome = scoped.messages.withdraw(readOwnId(params));
  if (outcome === undefined) return NOT_YOURS;
  const { message, isWithdrawn } = outcome;
  const { id, subject, state } = message;
  if (!isWithdrawn) {
    const goingOut = message.isSentByAgent
      ? "Its minute is over, so it goes out as soon as it can"
      : "The person approved it, so only they can stop it";
    const reason = state === "goingOut" ? goingOut : STATE_NOTES[state];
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
