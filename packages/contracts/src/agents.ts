import * as Schema from "effect/Schema";

import { SourceKind } from "./accounts.ts";
import { AttachmentView, AvatarTint } from "./inbox.ts";
import { WrittenText } from "./written.ts";

/** Clickable audit log row linking back to the touched item or channel. */
export const AgentActivityView = Schema.Struct({
  id: Schema.String,
  /**
   * Whether it sent, wrote or took back something, or only looked: at one item, a file, a list or a
   * search.
   */
  kind: Schema.Literals([
    "sent",
    "sending",
    "draft",
    "withdrawn",
    "read",
    "file",
    "list",
    "search",
  ]),
  /** What it was done with. Not known for what was done before Airdust kept it apart. */
  title: Schema.optional(Schema.String),
  description: Schema.String,
  /** The app that item is in. Not given for a list or a search. */
  source: Schema.optional(SourceKind),
  at: Schema.Number,
  targetSection: Schema.Literals(["inbox", "chats", "calendar", "agents"]),
  targetInboxId: Schema.optional(Schema.String),
  targetChannelId: Schema.optional(Schema.String),
});
export type AgentActivityView = typeof AgentActivityView.Type;

/**
 * Why no connection can be trusted: the key that signs them cannot be read right now, is gone, or
 * two different ones were found.
 */
export const AgentKeyProblem = Schema.Literals(["unreadable", "missing", "conflict"]);
export type AgentKeyProblem = typeof AgentKeyProblem.Type;

/** What a connection may do at most: read, also write drafts, or also send by itself. */
export const AgentLevel = Schema.Literals(["read", "draft", "write"]);
export type AgentLevel = typeof AgentLevel.Type;

/** The accounts a connection reads, those it may write drafts in, and those it may send from. */
export const AgentRights = Schema.Struct({
  read: Schema.Array(Schema.String),
  draft: Schema.Array(Schema.String),
  write: Schema.Array(Schema.String),
});
export type AgentRights = typeof AgentRights.Type;

/**
 * One change to that: another level, for some accounts or else as a whole, or a right on some
 * accounts.
 */
export const AgentChange = Schema.Union([
  Schema.Struct({
    level: AgentLevel,
    accountIds: Schema.optional(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    right: AgentLevel,
    accountIds: Schema.Array(Schema.String),
    enabled: Schema.Boolean,
  }),
]);
export type AgentChange = typeof AgentChange.Type;

/** The shapes an agent can choose from. None is the logo of an app. */
export const AGENT_GLYPHS = [
  "home",
  "plane",
  "globe",
  "briefcase",
  "bank",
  "card",
  "heart",
  "cloud",
  "rocket",
  "book",
  "pen",
  "terminal",
  "chart",
  "receipt",
  "leaf",
  "hammer",
  "music",
  "camera",
  "school",
  "shield",
  "mail",
] as const;

export const AGENT_ICON_COLORS = [
  "blue",
  "teal",
  "green",
  "amber",
  "red",
  "pink",
  "violet",
  "gray",
] as const;

/**
 * How an agent is told apart: a shape from the set, or one it drew itself. A drawing is the path of
 * a line on a grid of 24 by 24, never a picture or a file.
 */
export const AgentIcon = Schema.Union([
  Schema.Struct({
    glyph: Schema.Literals(AGENT_GLYPHS),
    color: Schema.Literals(AGENT_ICON_COLORS),
  }),
  Schema.Struct({ path: Schema.String, color: Schema.Literals(AGENT_ICON_COLORS) }),
]);
export type AgentIcon = typeof AgentIcon.Type;

/** MAC-signed local agent connection displayed in Agents view. */
export const AgentConnectionView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  client: Schema.String,
  icon: Schema.optional(AgentIcon),
  /** The icon it would like to have, until the owner uses it or not. */
  suggestedIcon: Schema.optional(AgentIcon),
  summary: Schema.String,
  lastActive: Schema.optional(Schema.Number),
  revoked: Schema.Boolean,
  isAltered: Schema.Boolean,
  authGeneration: Schema.Number,
  connectedAt: Schema.Number,
  rights: AgentRights,
  activity: Schema.Array(AgentActivityView),
});
export type AgentConnectionView = typeof AgentConnectionView.Type;

/**
 * What an assistant asks the owner for. Its name and reason are its own words, which nobody
 * checked, and asking gives it nothing.
 */
export const AccessRequestView = Schema.Struct({
  id: Schema.String,
  /** Shared by what was asked in one go, to be answered in one go. */
  groupId: Schema.String,
  /** The connection that asks for more. Left out when the assistant is not connected yet. */
  agentId: Schema.optional(Schema.String),
  name: Schema.String,
  /** The icon it would like to have. Left out when another connection has that one. */
  icon: Schema.optional(AgentIcon),
  reason: Schema.String,
  askedAt: Schema.Number,
  /** What it would have if the owner agreed to all of it. */
  wanted: AgentRights,
  /** What it asked for that fits no account here. */
  unknownAccounts: Schema.Array(Schema.String),
});
export type AccessRequestView = typeof AccessRequestView.Type;

/** New connection with its one-time token and how to reach the daemon from an assistant. */
export const AgentConnectResult = Schema.Struct({
  agentId: Schema.String,
  token: Schema.String,
  command: Schema.String,
  socketPath: Schema.String,
});
export type AgentConnectResult = typeof AgentConnectResult.Type;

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

/** An event as it was when the draft that changes it was written. */
const EventBeforeView = Schema.Struct({
  title: Schema.String,
  notes: Schema.String,
  startAt: Schema.Number,
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  locationName: Schema.String,
  /** Whether it is one date of a repeating event. Only that date changes. */
  isOneOfSeries: Schema.optional(Schema.Boolean),
});

/**
 * The event that a draft adds or changes once it is approved. Its people and notes are in the
 * draft.
 */
export const DraftEventView = Schema.Struct({
  calendarName: Schema.String,
  startAt: Schema.Number,
  /** The last second of the last day when it is all day. */
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  locationName: Schema.String,
  /** Whether it gets a Teams call. */
  withCall: Schema.Boolean,
  /** The account that invites the people, once that is clear. */
  senderId: Schema.optional(Schema.String),
  /** The accounts to invite them from, when the calendar has none of its own. */
  senders: Schema.optional(
    Schema.Array(Schema.Struct({ mailAccountId: Schema.String, address: Schema.String })),
  ),
  /**
   * Only given when the draft changes an event that exists. Times and a place that stay the same
   * are those the event has now.
   */
  before: Schema.optional(EventBeforeView),
});
export type DraftEventView = typeof DraftEventView.Type;

/** Full Agent Draft payload supporting both Mail reply (`04`/`04b`) and Teams chat reply (`04c`). */
export const AgentDraftDetailView = Schema.Struct({
  id: Schema.String,
  inboxId: Schema.String,
  draftRef: Schema.String,
  kind: Schema.Literals(["mail", "chat", "event"]),
  /** Only given for an event. */
  event: Schema.optional(DraftEventView),
  accountId: Schema.String,
  accountAddress: Schema.String,
  agentId: Schema.String,
  agentName: Schema.String,
  agentClient: Schema.String,
  isAgentRevoked: Schema.Boolean,
  createdTime: Schema.String,
  createdAt: Schema.optional(Schema.Number),
  isWaiting: Schema.optional(Schema.Boolean),
  subject: Schema.String,
  channelId: Schema.optional(Schema.String),
  channelName: Schema.optional(Schema.String),
  /** The first message of the thread it goes in. Nothing for one in the chat itself. */
  threadParentId: Schema.optional(Schema.String),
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
      isExcerptCut: Schema.optional(Schema.Boolean),
      /** Only the sender is known, as the mail is not downloaded. */
      isSenderOnly: Schema.optional(Schema.Boolean),
    }),
  ),
  /** What it does to that message instead of answering it: react, or take a reaction back. */
  reaction: Schema.optional(Schema.Struct({ emoji: Schema.String, isOn: Schema.Boolean })),
  bodyParagraphs: Schema.Array(Schema.String),
  closingText: Schema.String,
  closingWritten: Schema.optional(WrittenText),
  withSignature: Schema.optional(Schema.Boolean),
  claims: Schema.Array(DraftClaimView),
  citations: Schema.Array(DraftCitationView),
  attachments: Schema.Array(AttachmentView),
  /** How often its connection changed it since it was written. */
  agentEdits: Schema.optional(Schema.Number),
  /** The changes that were asked for, until its connection makes them. */
  feedback: Schema.optional(Schema.String),
  /** Whether its connection heard them. One that waits does so at once. */
  isFeedbackHeard: Schema.optional(Schema.Boolean),
  /** The changes that were asked for and that its connection made last. */
  doneFeedback: Schema.optional(Schema.String),
});
export type AgentDraftDetailView = typeof AgentDraftDetailView.Type;

/** How long what the person says about their tone can be. */
export const LONGEST_TONE = 300;

/** What the person told an agent about how they talk in a chat or to a mail address. */
export const KeptToneView = Schema.Struct({
  accountId: Schema.String,
  receiver: Schema.String,
  words: Schema.String,
});
export type KeptToneView = typeof KeptToneView.Type;

/** How something is handed to an assistant: by its id, or with all that was said around it. */
export type AgentCopyWay = "reference" | "context";

/** What is copied for an assistant. */
export interface AgentCopyView {
  readonly text: string;
  readonly way: AgentCopyWay;
  /** How many messages are in it, none in a reference. */
  readonly messageCount: number;
}
