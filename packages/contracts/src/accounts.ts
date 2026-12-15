import * as Schema from "effect/Schema";

/** Connected local communication or productivity source adapter kind. */
export const SourceKind = Schema.Literals([
  "mail",
  "teams",
  "calendar",
  "slack",
  "whatsapp",
  "safari",
]);
export type SourceKind = typeof SourceKind.Type;

/** Stable identifier for one connected account or profile across any source. */
export const AccountId = Schema.NonEmptyString.pipe(Schema.brand("AccountId"));
export type AccountId = typeof AccountId.Type;

/** Permission groups granted to a local CLI or MCP connection token. */
export const ActionGroup = Schema.Literals([
  "read",
  "organise",
  "draft",
  "send",
  "calendar",
  "presence",
]);
export type ActionGroup = typeof ActionGroup.Type;

/** Outbound safety policy enforced on agent-initiated sends. */
export const SendPolicy = Schema.Literals(["draft-only", "known-only", "human-confirm", "any"]);
export type SendPolicy = typeof SendPolicy.Type;

/** Summary of a single account synced into the local Airdust store. */
export const AccountSummary = Schema.Struct({
  id: AccountId,
  source: SourceKind,
  displayName: Schema.NonEmptyString,
  address: Schema.String,
});
export type AccountSummary = typeof AccountSummary.Type;
