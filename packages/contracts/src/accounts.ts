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

/** The apps whose conversations are shown as chats. */
export const ChatSourceId = Schema.Literals(["teams", "slack", "whatsapp"]);
export type ChatSourceId = typeof ChatSourceId.Type;

/** Sources exposed in onboarding and settings configuration panels. */
export const ConfiguredSourceId = Schema.Literals([
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
  "whatsapp",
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

/** Who runs a mail account, when that is one of the well-known ones. */
export const MailProvider = Schema.Literals(["google", "icloud", "microsoft", "yahoo"]);
export type MailProvider = typeof MailProvider.Type;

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
  mailProvider: Schema.optional(MailProvider),
});
export type AccountSummary = typeof AccountSummary.Type;

/** Summary row shown in Settings for each configured local source. */
export const SourceStatusSummary = Schema.Struct({
  id: ConfiguredSourceId,
  name: Schema.String,
  summary: Schema.String,
  configured: Schema.Boolean,
  /** Off was chosen in Settings. Signed out means there is no sign-in to read with. */
  state: Schema.Literals(["on", "off", "signed_out"]),
  freshness: AdapterFreshness,
  notice: Schema.optional(Schema.String),
});
export type SourceStatusSummary = typeof SourceStatusSummary.Type;

/** A channel, notes folder or list of reminders that can be switched on or off by itself. */
export const SourcePartView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** The team of a channel when there are several, or how much is in a folder or list. */
  note: Schema.optional(Schema.String),
  isOn: Schema.Boolean,
});
export type SourcePartView = typeof SourcePartView.Type;

const SOURCE_SWITCHES = {
  /** Whether the whole source was switched off in Settings, even before any account was found. */
  isOff: Schema.optional(Schema.Boolean),
  /** The accounts that come back when a source that is switched off is switched on again. */
  offAccountIds: Schema.optional(Schema.Array(Schema.String)),
  /** The account that was on last, once every account was switched off one by one. */
  lastOnAccountId: Schema.optional(Schema.String),
};

/** What was chosen for a channel, folder or list, by its id. */
const PART_CHOICES = Schema.optional(Schema.Record(Schema.String, Schema.Boolean));

/** Persisted per-source configuration synchronized between UI and daemon. */
export const SourceConfigMap = Schema.Struct({
  mail: Schema.Struct({
    ...SOURCE_SWITCHES,
    workEnabled: Schema.Boolean,
    personalEnabled: Schema.Boolean,
    workLabel: Schema.String,
    personalLabel: Schema.String,
    startMode: Schema.Literals(["zero", "unread"]),
    hideDock: Schema.Boolean,
    silenceBanners: Schema.Boolean,
  }),
  teams: Schema.Struct({
    ...SOURCE_SWITCHES,
    choices: PART_CHOICES,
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
    ...SOURCE_SWITCHES,
    granted: Schema.Boolean,
    cals: Schema.Struct({
      work: Schema.Boolean,
      personal: Schema.Boolean,
      teams: Schema.Boolean,
    }),
    mirrorBusy: Schema.Boolean,
  }),
  notes: Schema.Struct({
    ...SOURCE_SWITCHES,
    choices: PART_CHOICES,
    folders: Schema.Struct({
      work: Schema.Boolean,
      meetings: Schema.Boolean,
      personal: Schema.Boolean,
    }),
    placement: Schema.Literals(["search", "sidebar"]),
  }),
  reminders: Schema.Struct({
    ...SOURCE_SWITCHES,
    choices: PART_CHOICES,
    granted: Schema.Boolean,
    lists: Schema.Struct({
      work: Schema.Boolean,
      followups: Schema.Boolean,
      personal: Schema.Boolean,
    }),
    surfaceInInbox: Schema.Boolean,
  }),
  slack: Schema.Struct({
    ...SOURCE_SWITCHES,
    choices: PART_CHOICES,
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
  whatsapp: Schema.Struct({
    ...SOURCE_SWITCHES,
    choices: PART_CHOICES,
    channels: Schema.Struct({
      dms: Schema.Boolean,
    }),
    startMode: Schema.Literals(["zero", "unread"]),
  }),
});
export type SourceConfigMap = typeof SourceConfigMap.Type;

/** The settings of a source to change. What is left out stays as it is. */
export type SourceConfigPatch<K extends keyof SourceConfigMap> = {
  readonly [Field in keyof SourceConfigMap[K]]?: SourceConfigMap[K][Field] extends object
    ? Partial<SourceConfigMap[K][Field]>
    : SourceConfigMap[K][Field];
};

/** How an app runs: as any other, in the background without a Dock icon, or not at all. */
export const MacAppState = Schema.Literals(["shown", "hidden", "closed"]);
export type MacAppState = typeof MacAppState.Type;

/** What is ready on this Mac for messages from Airdust to go out with WhatsApp. */
export const WhatsAppSendingView = Schema.Struct({
  /** Texts can go out with the shortcut the person added. */
  hasShortcut: Schema.Boolean,
  /** Files, answers and reactions can go out through WhatsApp's window. */
  mayUseWindow: Schema.Boolean,
  app: MacAppState,
});
export type WhatsAppSendingView = typeof WhatsAppSendingView.Type;

/** How far WhatsApp is set up on this Mac for Airdust to read it and send with it. */
export const WhatsAppSetupView = Schema.Struct({
  isInstalled: Schema.Boolean,
  /** Without Full Disk Access it is not known whether a phone is linked. */
  mayRead: Schema.Boolean,
  isLinked: Schema.Boolean,
  mayUseWindow: Schema.Boolean,
});
export type WhatsAppSetupView = typeof WhatsAppSetupView.Type;
