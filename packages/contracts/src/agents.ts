import * as Schema from "effect/Schema";

import { SourceKind } from "./accounts.ts";
import { AttachmentView, AvatarTint } from "./inbox.ts";

/** One scoped source row in Agents & Account Access. */
export const AgentScopeView = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  primary: Schema.String,
  sourceKind: Schema.String,
  accessLabel: Schema.String,
  enabled: Schema.Boolean,
  pendingRequest: Schema.optional(Schema.Boolean),
  privateLocked: Schema.optional(Schema.Boolean),
});
export type AgentScopeView = typeof AgentScopeView.Type;

/** Clickable audit log row linking back to the touched item or channel. */
export const AgentActivityView = Schema.Struct({
  id: Schema.String,
  description: Schema.String,
  time: Schema.String,
  durationMs: Schema.optional(Schema.Number),
  targetSection: Schema.Literals(["inbox", "chats", "calendar", "agents"]),
  targetInboxId: Schema.optional(Schema.String),
  targetChannelId: Schema.optional(Schema.String),
});
export type AgentActivityView = typeof AgentActivityView.Type;

/** MAC-signed local agent connection displayed in Agents view. */
export const AgentConnectionView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  client: Schema.String,
  summary: Schema.String,
  statusBadge: Schema.optional(Schema.String),
  lastActive: Schema.optional(Schema.String),
  revoked: Schema.Boolean,
  authGeneration: Schema.Number,
  approvedDate: Schema.String,
  can: Schema.String,
  cannot: Schema.String,
  scopes: Schema.Array(AgentScopeView),
  activity: Schema.Array(AgentActivityView),
});
export type AgentConnectionView = typeof AgentConnectionView.Type;

/** Citation badge resolved across any authorized source for interactive hover cards. */
export const DraftCitationView = Schema.Struct({
  index: Schema.Number,
  targetHandle: Schema.String,
  source: SourceKind,
  sourceLabel: Schema.String,
  authorName: Schema.String,
  authorAvatar: Schema.optional(Schema.String),
  authorInitials: Schema.String,
  authorTint: AvatarTint,
  channelId: Schema.optional(Schema.String),
  time: Schema.String,
  title: Schema.String,
  quote: Schema.String,
  highlightText: Schema.String,
  targetSection: Schema.Literals(["inbox", "chats", "calendar", "agents"]),
  targetInboxId: Schema.optional(Schema.String),
  sourceRev: Schema.Number,
});
export type DraftCitationView = typeof DraftCitationView.Type;

/** Factual claim check attached to an agent draft. */
export const DraftClaimView = Schema.Struct({
  id: Schema.String,
  sentence: Schema.String,
  reason: Schema.String,
  removed: Schema.Boolean,
});
export type DraftClaimView = typeof DraftClaimView.Type;

/** Full Agent Draft payload supporting both Mail reply (`04`/`04b`) and Teams chat reply (`04c`). */
export const AgentDraftDetailView = Schema.Struct({
  id: Schema.String,
  inboxId: Schema.String,
  draftRef: Schema.String,
  kind: Schema.Literals(["mail", "chat"]),
  accountId: Schema.String,
  accountAddress: Schema.String,
  agentId: Schema.String,
  agentName: Schema.String,
  agentClient: Schema.String,
  createdTime: Schema.String,
  subject: Schema.String,
  channelId: Schema.optional(Schema.String),
  channelName: Schema.optional(Schema.String),
  toRecipients: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      email: Schema.String,
      initials: Schema.String,
      tint: AvatarTint,
      avatarUrl: Schema.optional(Schema.String),
      knownCorrespondent: Schema.Boolean,
    }),
  ),
  ccRecipients: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      email: Schema.String,
      initials: Schema.String,
      tint: AvatarTint,
      avatarUrl: Schema.optional(Schema.String),
      knownCorrespondent: Schema.Boolean,
    }),
  ),
  parentContext: Schema.optional(
    Schema.Struct({
      author: Schema.String,
      recipientsLine: Schema.String,
      time: Schema.String,
      initials: Schema.String,
      tint: AvatarTint,
      avatarUrl: Schema.optional(Schema.String),
      excerpt: Schema.String,
    }),
  ),
  bodyParagraphs: Schema.Array(Schema.String),
  closingText: Schema.String,
  claims: Schema.Array(DraftClaimView),
  citations: Schema.Array(DraftCitationView),
  attachments: Schema.Array(AttachmentView),
});
export type AgentDraftDetailView = typeof AgentDraftDetailView.Type;
