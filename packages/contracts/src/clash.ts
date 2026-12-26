import * as Schema from "effect/Schema";

/** An event of the reader that runs at the same time as another one, and for how long. */
export const EventClashView = Schema.Struct({
  title: Schema.String,
  accountId: Schema.String,
  calendarId: Schema.Literals(["work", "personal", "teams"]),
  owningAccounts: Schema.Array(Schema.String),
  startHour: Schema.Number,
  minutes: Schema.Number,
});
export type EventClashView = typeof EventClashView.Type;
