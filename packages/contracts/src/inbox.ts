import * as Schema from "effect/Schema";

import { SourceKind } from "./accounts.ts";

/** Visual avatar tint key bound to a person identity. */
export const AvatarTint = Schema.Literals(["a", "b", "c", "d", "e", "f", "g"]);
export type AvatarTint = typeof AvatarTint.Type;

/** Whether the person on the other side of a one-to-one chat is there. */
export const ChatPresence = Schema.Literals([
  "online",
  "busy",
  "meeting",
  "call",
  "presenting",
  "doNotDisturb",
  "backSoon",
  "idle",
  "outOfOffice",
  "outOfOfficeOnline",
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
  /** Another one when a better picture takes the place of that one. */
  previewVersion: Schema.optional(Schema.String),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
  durationMs: Schema.optional(Schema.Number),
  /** How loud a voice message is from start to end, each from 0 to 100. */
  waveform: Schema.optional(Schema.Array(Schema.Number)),
  /** What is said in a voice message. Empty when macOS heard no clear words. */
  voiceText: Schema.optional(Schema.String),
  /** True for a voice message from before they were written out, which happens when asked. */
  canWriteOut: Schema.optional(Schema.Boolean),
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

/** Where an inbox item sits. */
export const InboxPlace = Schema.Struct({
  state: InboxTriageState,
  snoozedUntil: Schema.optional(Schema.Number),
  snoozeLabel: Schema.optional(Schema.String),
});
export type InboxPlace = typeof InboxPlace.Type;

/** How an item was before it was moved, which is all it takes to put it back as it was. */
export const InboxBefore = Schema.Struct({
  ...InboxPlace.fields,
  id: Schema.String,
  /** When its newest message came. One that came later is news, which is never put away again. */
  arrivedAt: Schema.Number,
  unread: Schema.Boolean,
  wokeAt: Schema.optional(Schema.Number),
  seenArrivedAt: Schema.optional(Schema.Number),
  isFlagKept: Schema.Boolean,
  settledAt: Schema.optional(Schema.Number),
  /** The move that Apple Mail makes of its messages too, for them to come back there as well. */
  mailMoveId: Schema.optional(Schema.Number),
  /** The folder its messages were on their way to, when that was taken back in time. */
  mailFolder: Schema.optional(
    Schema.Struct({
      name: Schema.String,
      path: Schema.Array(Schema.String),
      isNew: Schema.Boolean,
    }),
  ),
});
export type InboxBefore = typeof InboxBefore.Type;

/** What is not back, or not yet, and why. Everything else is. */
export const InboxPutBackResult = Schema.Struct({
  missing: Schema.Array(Schema.Struct({ id: Schema.String, reason: Schema.String })),
});
export type InboxPutBackResult = typeof InboxPutBackResult.Type;

/** Outcome of moving an inbox item, including whether Apple Mail will follow. */
export const InboxTriageResult = Schema.Struct({
  ok: Schema.Literal(true),
  /** Missing when nothing moved. */
  before: Schema.optional(InboxBefore),
  mail: Schema.optional(Schema.Literals(["queued", "local", "blocked"])),
});
export type InboxTriageResult = typeof InboxTriageResult.Type;

/** Whether macOS lets Airdust change Apple Mail, when that turned out to be different. */
export type MailAccessNews = "denied" | "allowed";

/**
 * A move Apple Mail would not make, so its thread is back in the inbox. One that was to go back
 * there is still where it was moved to.
 */
export const RefusedMailMove = Schema.Struct({
  action: Schema.Literals(["archive", "trash", "folder", "back"]),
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
  /**
   * Set for a chat whose text, time and thread are those of an answer the person wrote: when the
   * message came that the row is for.
   */
  answeredArrivedAt: Schema.optional(Schema.Number),
  /** Set for a chat that a reaction brought in: when the message was written that it is on. */
  reactedMessageAt: Schema.optional(Schema.Number),
  /**
   * Set for an open chat in which something newer came in for the person that its row does not
   * show, as it was read elsewhere: when that was, which is where the chat goes once it is
   * settled.
   */
  settlesAt: Schema.optional(Schema.Number),
  /** Set for an open chat in which something else is unread, which it still is once it is settled. */
  staysUnread: Schema.optional(Schema.Boolean),
  eventStartAt: Schema.optional(Schema.Number),
  initials: Schema.optional(Schema.String),
  tint: Schema.optional(AvatarTint),
  avatarUrl: Schema.optional(Schema.String),
  /** Set for a one-to-one chat while it is known. */
  presence: Schema.optional(ChatPresence),
  channelId: Schema.optional(Schema.String),
  /** Set when the message a chat row shows is a reply inside a thread. */
  threadParentId: Schema.optional(Schema.String),
  calendarDay: Schema.optional(Schema.String),
  calendarDayNum: Schema.optional(Schema.Number),
  draftRef: Schema.optional(Schema.String),
  agentClient: Schema.optional(Schema.String),
  /** True when the text of a chat row was said in a voice message. */
  isVoice: Schema.optional(Schema.Boolean),
  unread: Schema.Boolean,
  /** Set for a settled chat with messages that were not read, as in a muted chat. */
  hasUnreadInSettled: Schema.optional(Schema.Boolean),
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
  /** What the reply is called unless the user changes it, such as "Re: Q4 runway numbers". */
  subject: Schema.String,
  /** The message is not on this Mac, so whom it asks to answer and who else got it is unknown. */
  isSenderOnly: Schema.optional(Schema.Boolean),
  /** A reply is likely to be read by nobody, because a machine sent this. */
  isSendOnly: Schema.optional(Schema.Boolean),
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
  /** Whether it passes another mail on, which is then part of what it says. */
  isForward: Schema.optional(Schema.Boolean),
  attachments: Schema.Array(AttachmentView),
  /** Opens the mail in Apple Mail from anywhere on the Mac. */
  link: Schema.optional(Schema.String),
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
  messages: Schema.Array(MailThreadMessage),
  messageToAnswerId: Schema.optional(Schema.String),
  stagedReplies: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      author: Schema.String,
      avatarUrl: Schema.optional(Schema.String),
      time: Schema.String,
      body: Schema.String,
      account: Schema.String,
      to: Schema.String,
      cc: Schema.String,
      bcc: Schema.String,
      subject: Schema.optional(Schema.String),
      stagedNoSend: Schema.Boolean,
      outboxState: Schema.optional(Schema.String),
      reason: Schema.optional(Schema.String),
      /** True when retrying an uncertain send that may already have been delivered. */
      mayHaveBeenSent: Schema.optional(Schema.Boolean),
      /** The name of the agent that sends it by itself. */
      sentBy: Schema.optional(Schema.String),
    }),
  ),
});
export type MailThreadDetail = typeof MailThreadDetail.Type;

/** One calendar-aware snooze preset generated from the user's live schedule. */
export const SnoozePresetView = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detail: Schema.String,
  wakeAt: Schema.Number,
  eventRef: Schema.optional(Schema.String),
});
export type SnoozePresetView = typeof SnoozePresetView.Type;
/** What helps to finish a new mail. */
export const NewMessageHints = Schema.Struct({
  /** A conversation that is about the same already. */
  going: Schema.optional(
    Schema.Struct({
      inboxId: Schema.String,
      title: Schema.String,
      /** What a reply in it is called. */
      replySubject: Schema.String,
    }),
  ),
});
export type NewMessageHints = typeof NewMessageHints.Type;
