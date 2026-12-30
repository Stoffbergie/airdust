import * as Schema from "effect/Schema";

import { AvatarTint } from "./inbox.ts";

/** What the owner is up to, shown to others on every account until the time is up. */
export const OwnStatus = Schema.Struct({
  emoji: Schema.String,
  text: Schema.String,
  /** Left out when it stays until the owner takes it away. */
  untilMs: Schema.optional(Schema.Number),
});
export type OwnStatus = typeof OwnStatus.Type;

/** A time away, with the reply that whoever writes gets. */
export const OutOfOffice = Schema.Struct({
  fromMs: Schema.Number,
  /** The start of the day the owner is back. */
  backMs: Schema.Number,
  message: Schema.String,
  accountIds: Schema.Array(Schema.String),
});
export type OutOfOffice = typeof OutOfOffice.Type;

/** What others see of the owner on one account. */
export const OwnPresenceAccount = Schema.Struct({
  accountId: Schema.String,
  source: Schema.Literals(["teams", "slack"]),
  label: Schema.String,
  address: Schema.String,
  shows: Schema.Literals(["online", "busy", "status", "outOfOffice", "offline"]),
  /** Until when the meeting takes that makes the owner busy, when it is in the calendar. */
  busyUntilMs: Schema.optional(Schema.Number),
  /** Whether the app of this account was not told yet of what the owner changed. */
  isWaiting: Schema.Boolean,
  /** Whether this Mac shows the owner as there. A status also stays while it does not. */
  isThere: Schema.Boolean,
});
export type OwnPresenceAccount = typeof OwnPresenceAccount.Type;

export const OwnPresenceView = Schema.Struct({
  /** How the owner themself looks. The initials are empty when there is no name. */
  face: Schema.Struct({
    initials: Schema.String,
    tint: AvatarTint,
    avatarUrl: Schema.optional(Schema.String),
  }),
  status: Schema.optional(OwnStatus),
  outOfOffice: Schema.optional(OutOfOffice),
  accounts: Schema.Array(OwnPresenceAccount),
});
export type OwnPresenceView = typeof OwnPresenceView.Type;
