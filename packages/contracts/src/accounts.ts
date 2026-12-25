import * as Schema from "effect/Schema";

/** Connected local communication or productivity source adapter kind. */
export const SourceKind = Schema.Literals([
  "mail",
  "teams",
  "calendar",
  "slack",
  "notes",
  "reminders",
  "whatsapp",
  "safari",
]);
export type SourceKind = typeof SourceKind.Type;

/** Sources exposed in onboarding and settings configuration panels. */
export const ConfiguredSourceId = Schema.Literals([
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
]);
export type ConfiguredSourceId = typeof ConfiguredSourceId.Type;

/** Stable identifier for one connected account or principal across any source. */
export const AccountId = Schema.NonEmptyString.pipe(Schema.brand("AccountId"));
export type AccountId = typeof AccountId.Type;

/** Permission groups granted to a local CLI or MCP connection token. */
export const ActionGroup = Schema.Literals([
  "read",
  "triage",
  "organise",
  "draft",
  "send",
  "calendar",
  "calendar_rsvp",
  "notes_read",
  "reminders_write",
  "presence",
]);
export type ActionGroup = typeof ActionGroup.Type;

/** Outbound safety policy enforced on agent-initiated sends. */
export const SendPolicy = Schema.Literals(["draft-only", "known-only", "human-confirm", "any"]);
export type SendPolicy = typeof SendPolicy.Type;

/** Connection health state reported by each zero-auth local source adapter. */
export const AdapterFreshness = Schema.Literals([
  "live",
  "degraded",
  "stale",
  "reconnect_required",
  "permission_required",
  "unavailable",
]);
export type AdapterFreshness = typeof AdapterFreshness.Type;

/** Summary of a single account or principal synced into the local Airdust store. */
export const AccountSummary = Schema.Struct({
  seq: Schema.Number,
  id: AccountId,
  source: SourceKind,
  displayName: Schema.NonEmptyString,
  label: Schema.String,
  address: Schema.String,
  isPersonal: Schema.Boolean,
  freshness: AdapterFreshness,
  enabled: Schema.Boolean,
  messagesSoFar: Schema.optional(Schema.Number),
  color: Schema.optional(Schema.String),
  readOnly: Schema.optional(Schema.Boolean),
  icon: Schema.optional(Schema.String),
});
export type AccountSummary = typeof AccountSummary.Type;

/** Summary row shown in Settings for each configured local source. */
export const SourceStatusSummary = Schema.Struct({
  id: ConfiguredSourceId,
  name: Schema.String,
  summary: Schema.String,
  configured: Schema.Boolean,
  freshness: AdapterFreshness,
  notice: Schema.optional(Schema.String),
});
export type SourceStatusSummary = typeof SourceStatusSummary.Type;

/** Persisted per-source configuration synchronized between UI and daemon. */
export const SourceConfigMap = Schema.Struct({
  mail: Schema.Struct({
    workEnabled: Schema.Boolean,
    personalEnabled: Schema.Boolean,
    workLabel: Schema.String,
    personalLabel: Schema.String,
    startMode: Schema.Literals(["zero", "unread"]),
    hideDock: Schema.Boolean,
    silenceBanners: Schema.Boolean,
  }),
  teams: Schema.Struct({
    channels: Schema.Struct({
      dms: Schema.Boolean,
      launch: Schema.Boolean,
      arch: Schema.Boolean,
      crit: Schema.Boolean,
      ops: Schema.Boolean,
    }),
    startMode: Schema.Literals(["zero", "unread"]),
    silenceBanners: Schema.Boolean,
  }),
  calendar: Schema.Struct({
    granted: Schema.Boolean,
    cals: Schema.Struct({
      work: Schema.Boolean,
      personal: Schema.Boolean,
      teams: Schema.Boolean,
    }),
    mirrorBusy: Schema.Boolean,
  }),
  notes: Schema.Struct({
    folders: Schema.Struct({
      work: Schema.Boolean,
      meetings: Schema.Boolean,
      personal: Schema.Boolean,
    }),
    placement: Schema.Literals(["search", "sidebar"]),
  }),
  reminders: Schema.Struct({
    granted: Schema.Boolean,
    lists: Schema.Struct({
      work: Schema.Boolean,
      followups: Schema.Boolean,
      personal: Schema.Boolean,
    }),
    surfaceInInbox: Schema.Boolean,
  }),
  slack: Schema.Struct({
    connected: Schema.Boolean,
    channels: Schema.Struct({
      dms: Schema.Boolean,
      engineering: Schema.Boolean,
      design: Schema.Boolean,
      general: Schema.Boolean,
    }),
    startMode: Schema.Literals(["zero", "unread"]),
    silenceBanners: Schema.Boolean,
  }),
});
export type SourceConfigMap = typeof SourceConfigMap.Type;
