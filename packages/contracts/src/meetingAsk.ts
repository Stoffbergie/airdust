import * as Schema from "effect/Schema";

/** How a question to the organiser of a meeting goes out: from a mailbox, or in their chat. */
export const MeetingAskRoute = Schema.Struct({
  kind: Schema.Literals(["mail", "teams", "slack"]),
  /** The mailbox it goes out from, or the conversation it goes into. */
  id: Schema.String,
  /** The address the organiser sees it come from. */
  from: Schema.String,
});
export type MeetingAskRoute = typeof MeetingAskRoute.Type;

/** A question to the organiser for another time, sent or on its way. */
export const MeetingAskView = Schema.Struct({
  outboxId: Schema.String,
  /** The time that was asked for. */
  startAt: Schema.Number,
  /** `waiting` can still be taken back. `held` was not sent, because sending is off. */
  state: Schema.Literals(["waiting", "sending", "sent", "held", "failed", "uncertain"]),
});
export type MeetingAskView = typeof MeetingAskView.Type;
