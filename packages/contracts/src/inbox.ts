import * as Schema from "effect/Schema";

import { SourceKind } from "./accounts.ts";
import { EventClashView } from "./clash.ts";

/** Visual avatar tint key bound to a person identity. */
export const AvatarTint = Schema.Literals(["a", "b", "c", "d", "e", "f", "g"]);
export type AvatarTint = typeof AvatarTint.Type;

/** Whether the person on the other side of a one-to-one chat is there. */
export const ChatPresence = Schema.Literals([
  "online",
  "busy",
  "meeting",
  "idle",
  "offline",
  "unknown",
]);

/** Polymorphic inbox row archetype rendered in the Unified Inbox feed. */
export const InboxItemKind = Schema.Literals(["mail", "channel", "calendar", "agent", "reminder"]);
export type InboxItemKind = typeof InboxItemKind.Type;

/** RSVP response state for an invitation. */
export const RsvpStatus = Schema.Literals(["pending", "proposed", "accepted", "maybe", "declined"]);
export type RsvpStatus = typeof RsvpStatus.Type;

/** Attachment chip descriptor shared across mail, chat, and drafts. */
export const AttachmentView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  sizeLabel: Schema.String,
  isInline: Schema.Boolean,
  isDownloaded: Schema.Boolean,
  previewPages: Schema.optional(Schema.Number),
  previewTitle: Schema.optional(Schema.String),
  /** True for a chat file from before Airdust kept where files are. It can be looked up. */
  isPlaceMissing: Schema.optional(Schema.Boolean),
  /** True when there is a picture of it to show, also for a video. */
  hasPreview: Schema.optional(Schema.Boolean),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
  durationMs: Schema.optional(Schema.Number),
  /** How loud a voice message is from start to end, each from 0 to 100. */
  waveform: Schema.optional(Schema.Array(Schema.Number)),
  /** Where it opens in the browser, for a file that cannot be read here. */
  webUrl: Schema.optional(Schema.String),
});
export type AttachmentView = typeof AttachmentView.Type;

/** Where the user put an item. Not known for a message that is only in a mail folder. */
export const InboxTriageState = Schema.Literals([
  "open",
  "snoozed",
  "settled",
  "archived",
  "deleted",
]);
export type InboxTriageState = typeof InboxTriageState.Type;

/** Where an inbox item sits, enough to put it back exactly where it was. */
export const InboxPlace = Schema.Struct({
  state: InboxTriageState,
  snoozedUntil: Schema.optional(Schema.Number),
  snoozeLabel: Schema.optional(Schema.String),
  /** The mail folder an archived item was on its way to, and whether it was still to be made. */
  folder: Schema.optional(
    Schema.Struct({ path: Schema.Array(Schema.String), isNew: Schema.Boolean }),
  ),
});
export type InboxPlace = typeof InboxPlace.Type;

/** What takes a move back. It is sent to `inbox.undo` as it came. */
export const InboxUndo = Schema.Struct({
  restore: InboxPlace,
  /** Tells the move from a later one, which its undo leaves alone. */
  expected: Schema.Union([InboxTriageState, Schema.Literal("folder")]),
});
export type InboxUndo = typeof InboxUndo.Type;

/** Outcome of moving an inbox item, including whether Apple Mail will follow. */
export const InboxTriageResult = Schema.Struct({
  ok: Schema.Literal(true),
  undo: InboxUndo,
  mail: Schema.optional(Schema.Literals(["queued", "local", "blocked"])),
});
export type InboxTriageResult = typeof InboxTriageResult.Type;

/** A move Apple Mail would not make, so its thread is back in the inbox. */
export const RefusedMailMove = Schema.Struct({
  action: Schema.Literals(["archive", "trash", "folder"]),
  sender: Schema.String,
  /** The name of the folder, for a move to one. */
  folderName: Schema.optional(Schema.String),
});
export type RefusedMailMove = typeof RefusedMailMove.Type;

/** Narrow hot row projected into the Unified Inbox list. */
export const InboxItemView = Schema.Struct({
  id: Schema.String,
  triageState: Schema.optional(InboxTriageState),
  kind: InboxItemKind,
  source: SourceKind,
  accountId: Schema.String,
  account: Schema.String,
  group: Schema.String,
  sender: Schema.String,
  senderEmail: Schema.optional(Schema.String),
  title: Schema.String,
  snippet: Schema.String,
  time: Schema.String,
  arrivedAt: Schema.Number,
  eventStartAt: Schema.optional(Schema.Number),
  initials: Schema.optional(Schema.String),
  tint: Schema.optional(AvatarTint),
  avatarUrl: Schema.optional(Schema.String),
  /** Set for a one-to-one chat while it is known. */
  presence: Schema.optional(ChatPresence),
  channelId: Schema.optional(Schema.String),
  /** Set when the newest chat message is a reply inside a thread. */
  threadParentId: Schema.optional(Schema.String),
  calendarDay: Schema.optional(Schema.String),
  calendarDayNum: Schema.optional(Schema.Number),
  draftRef: Schema.optional(Schema.String),
  agentClient: Schema.optional(Schema.String),
  unread: Schema.Boolean,
  flagged: Schema.Boolean,
  cue: Schema.optional(Schema.String),
  rev: Schema.Number,
});
export type InboxItemView = typeof InboxItemView.Type;

/** Standard mailbox view role or custom Apple Mail folder. */
export const MailFolderKind = Schema.Literals([
  "inbox",
  "snoozed",
  "settled",
  "drafts",
  "sent",
  "archive",
  "junk",
  "trash",
  "mailbox",
]);
export type MailFolderKind = typeof MailFolderKind.Type;

/** One real Apple Mail folder discovered in the local Envelope Index. */
export const MailFolderSummary = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  name: Schema.String,
  path: Schema.String,
  role: MailFolderKind,
  unreadCount: Schema.Number,
  totalCount: Schema.Number,
});
export type MailFolderSummary = typeof MailFolderSummary.Type;

/** A folder a conversation can go to, with who of its people already has the most mail there. */
export const MailMoveFolder = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  familiar: Schema.optional(Schema.Struct({ name: Schema.String, count: Schema.Number })),
});
export type MailMoveFolder = typeof MailMoveFolder.Type;

/** Where a conversation can go, or in `unavailable` why it cannot be moved. */
export const MailMoveFolders = Schema.Struct({
  unavailable: Schema.optional(Schema.String),
  folders: Schema.Array(MailMoveFolder),
});
export type MailMoveFolders = typeof MailMoveFolders.Type;

/** Recipients of a reply and a reply-all, as `Name <address>` lists. */
export const MailReplyTargets = Schema.Struct({
  reply: Schema.String,
  replyAllTo: Schema.String,
  replyAllCc: Schema.String,
  replyAllCount: Schema.Number,
  /** The message is not on this Mac, so whom it asks to answer and who else got it is unknown. */
  isSenderOnly: Schema.optional(Schema.Boolean),
});
export type MailReplyTargets = typeof MailReplyTargets.Type;

/** Somebody a mail went to. The name is the address when Apple Mail knows no other. */
export const MailPerson = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  initials: Schema.String,
  /** Whether it is one of the user's own addresses, in any account. */
  isMe: Schema.Boolean,
});
export type MailPerson = typeof MailPerson.Type;

/** One parsed message inside an email thread (lazy-loaded from `.emlx`). */
export const MailThreadMessage = Schema.Struct({
  id: Schema.String,
  senderName: Schema.String,
  senderEmail: Schema.String,
  /** Whether the user wrote it, from any of their accounts. */
  isOwn: Schema.Boolean,
  /** Everyone it went to; both lists are empty while that is not known. */
  to: Schema.Array(MailPerson),
  cc: Schema.Array(MailPerson),
  recipientsSummary: Schema.String,
  toList: Schema.Array(Schema.String),
  ccList: Schema.Array(Schema.String),
  time: Schema.String,
  createdAt: Schema.Number,
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  snippet: Schema.String,
  bodyParagraphs: Schema.Array(Schema.String),
  bodyHtml: Schema.optional(Schema.String),
  isPartial: Schema.Boolean,
  isDeferred: Schema.optional(Schema.Boolean),
  attachments: Schema.Array(AttachmentView),
  replyTargets: Schema.optional(MailReplyTargets),
});
export type MailThreadMessage = typeof MailThreadMessage.Type;

/** Full thread payload rendered by the Mail detail pane. */
export const MailThreadDetail = Schema.Struct({
  inboxId: Schema.String,
  threadId: Schema.String,
  handle: Schema.String,
  accountId: Schema.String,
  accountAddress: Schema.String,
  subject: Schema.String,
  replyAllCount: Schema.Number,
  messages: Schema.Array(MailThreadMessage),
  messageToAnswerId: Schema.optional(Schema.String),
  stagedReplies: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      author: Schema.String,
      time: Schema.String,
      body: Schema.String,
      account: Schema.String,
      recipients: Schema.optional(Schema.String),
      stagedNoSend: Schema.Boolean,
      outboxState: Schema.optional(Schema.String),
      reason: Schema.optional(Schema.String),
    }),
  ),
});
export type MailThreadDetail = typeof MailThreadDetail.Type;

/** Live principal-bound hover peek card payload for all four inbox row types. */
export const HoverPeekView = Schema.Struct({
  inboxId: Schema.String,
  kind: InboxItemKind,
  rev: Schema.Number,
  headerLabel: Schema.String,
  timeLabel: Schema.String,
  title: Schema.String,
  subtitle: Schema.optional(Schema.String),
  senderName: Schema.optional(Schema.String),
  senderAvatar: Schema.optional(Schema.String),
  senderInitials: Schema.optional(Schema.String),
  senderTint: Schema.optional(AvatarTint),
  snippet: Schema.optional(Schema.String),
  attachmentSummary: Schema.optional(Schema.String),
  unreadBadge: Schema.optional(Schema.String),
  chatPreviewLines: Schema.optional(
    Schema.Array(
      Schema.Struct({
        author: Schema.String,
        avatarUrl: Schema.optional(Schema.String),
        initials: Schema.String,
        tint: AvatarTint,
        body: Schema.String,
        highlighted: Schema.Boolean,
      }),
    ),
  ),
  footerMeta: Schema.optional(Schema.String),
  draftRef: Schema.optional(Schema.String),
  clash: Schema.optional(EventClashView),
  openSlotLabel: Schema.optional(Schema.String),
  horizonBlocks: Schema.optional(
    Schema.Array(
      Schema.Struct({
        title: Schema.String,
        startHour: Schema.Number,
        durationMinutes: Schema.Number,
        lane: Schema.Literals(["primary", "conflict", "open"]),
        calendarTone: Schema.Literals(["work", "personal", "teams"]),
      }),
    ),
  ),
});
export type HoverPeekView = typeof HoverPeekView.Type;

/** One calendar-aware snooze preset generated from the user's live schedule. */
export const SnoozePresetView = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detail: Schema.String,
  wakeAt: Schema.Number,
  eventRef: Schema.optional(Schema.String),
});
export type SnoozePresetView = typeof SnoozePresetView.Type;

/** Live day availability bar and event-anchored presets for the Snooze popover. */
export const SnoozeContextView = Schema.Struct({
  nextFreeLabel: Schema.optional(Schema.String),
  windowStartHour: Schema.Number,
  windowEndHour: Schema.Number,
  busyBlocks: Schema.Array(
    Schema.Struct({
      title: Schema.String,
      startHour: Schema.Number,
      durationMinutes: Schema.Number,
      calendarTone: Schema.Literals(["work", "personal", "teams"]),
    }),
  ),
  presets: Schema.Array(SnoozePresetView),
});
export type SnoozeContextView = typeof SnoozeContextView.Type;
