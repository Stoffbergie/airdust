import * as Schema from "effect/Schema";

/** Where a question to the organiser of a meeting goes out. */
export const MeetingAskRoute = Schema.Struct({
  app: Schema.Literals(["teams", "slack", "mail"]),
  /** The one-to-one chat, or the mail account it goes out from. */
  id: Schema.String,
  /** The address or name the organiser sees it come from. */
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
