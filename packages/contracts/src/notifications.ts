import * as Schema from "effect/Schema";

/** An app that can notify about the same things as Airdust. */
export const NotifyingApp = Schema.Literals(["mail", "teams", "slack", "whatsapp"]);
export type NotifyingApp = typeof NotifyingApp.Type;

/** Whether Airdust shows notifications, and whether macOS lets it. */
export const NotificationsView = Schema.Struct({
  isOn: Schema.Boolean,
  /** `unavailable` where there is no macOS to show them, such as with sample data. */
  access: Schema.Literals(["granted", "denied", "not_asked", "unavailable"]),
  /** The other apps whose notifications are known to be off. */
  quietApps: Schema.Array(NotifyingApp),
});
export type NotificationsView = typeof NotificationsView.Type;

/** What is open in the window while it is in front, so that no notification is needed for it. */
export const ItemInView = Schema.Struct({
  inboxId: Schema.optional(Schema.String),
  channelId: Schema.optional(Schema.String),
  threadParentId: Schema.optional(Schema.String),
  /** In a narrow window a thread or the details lie over the messages of the chat. */
  isTimelineHidden: Schema.optional(Schema.Boolean),
});
export type ItemInView = typeof ItemInView.Type;
