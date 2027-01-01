import * as Schema from "effect/Schema";

import { SourceKind } from "./accounts.ts";
import { InboxItemKind } from "./inbox.ts";

/** What someone wants to tell: something is wrong, or something could be better. */
export const FeedbackKind = Schema.Literals(["problem", "idea"]);
export type FeedbackKind = typeof FeedbackKind.Type;

/** Why something did not work, as far as that can be told without its message. */
export const TraceReason = Schema.Literals([
  "timeout",
  "refused",
  "offline",
  "not-found",
  "closed",
  "denied",
  "other",
]);
export type TraceReason = typeof TraceReason.Type;

const TRACE_CODE = /^#[0-9a-f]{4,8}$/;
const TRACE_NAME = /^[a-z][A-Za-z_-]{0,40}(\.[A-Za-z]{1,40})?$/;
const TRACE_VALUE =
  /^(#[0-9a-f]{4,8}|true|false|\d{1,9} (letters|entries)|mail|teams|calendar|notes|reminders|slack|whatsapp)$/;
const TRACE_PLACE = /^[A-Za-z0-9_-]{1,60}\.(ts|tsx|js|mjs):\d{1,7}:\d{1,7}$/;
const TRACE_FAULT = /^[A-Z][A-Za-z]{0,40}$/;
const TRACE_KEY = /^[a-z][A-Za-z]{0,30}$/;

const TraceCode = Schema.String.check(Schema.isPattern(TRACE_CODE));
const TraceName = Schema.String.check(Schema.isPattern(TRACE_NAME));
const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000_000_000_000 }));

/** Which part of Airdust did a step. */
export const TraceStepKind = Schema.Literals([
  "ask",
  "read",
  "mail",
  "send",
  "network",
  "click",
  "key",
  "crash",
]);
export type TraceStepKind = typeof TraceStepKind.Type;

/**
 * One thing Airdust did. Every field is a number, a word from the code of Airdust or a code made up
 * for one report, so no name, address or text fits in it.
 */
export const TraceStep = Schema.Struct({
  /** Milliseconds since the first step. */
  at: Count,
  kind: TraceStepKind,
  name: TraceName,
  /** What was asked with: a made-up code for an item, a switch, or how long something was. */
  with: Schema.optional(
    Schema.Record(
      Schema.String.check(Schema.isPattern(TRACE_KEY)),
      Schema.String.check(Schema.isPattern(TRACE_VALUE)),
    ),
  ),
  ms: Schema.optional(Count),
  /** How often it happened in a row. */
  times: Schema.optional(Count),
  /** Where was clicked, in points from the top left of the window. */
  x: Schema.optional(Count),
  y: Schema.optional(Count),
  failed: Schema.optional(TraceReason),
  /** The class of the error. */
  fault: Schema.optional(Schema.String.check(Schema.isPattern(TRACE_FAULT))),
  /** The file and line of Airdust it went wrong in. */
  place: Schema.optional(Schema.String.check(Schema.isPattern(TRACE_PLACE))),
});
export type TraceStep = typeof TraceStep.Type;

/** What was on screen when someone opened the feedback panel. */
export const TraceWindow = Schema.Struct({
  width: Count,
  height: Count,
  section: Schema.String.check(Schema.isPattern(TRACE_NAME)),
  theme: Schema.Literals(["plain", "sky", "garden", "dusk", "deep"]),
  isDark: Schema.Boolean,
});
export type TraceWindow = typeof TraceWindow.Type;

/** The shape of one inbox row: everything that decides how it behaves, and nothing it says. */
export const TraceRow = Schema.Struct({
  code: TraceCode,
  kind: InboxItemKind,
  source: SourceKind,
  /** The place of its account in the list of accounts, from 1. */
  account: Count,
  unread: Schema.Boolean,
  flagged: Schema.Boolean,
  /** Minutes before the report. Zero for what is still to come. */
  age: Count,
  senderLetters: Count,
  titleLetters: Count,
  textLetters: Count,
});
export type TraceRow = typeof TraceRow.Type;

/** What kind of account it is, as mail behaves differently in Gmail. */
const TraceAccount = Schema.Struct({ source: SourceKind, isGmail: Schema.Boolean });

/** What a report says about what happened, without names or messages. */
export const FeedbackTrace = Schema.Struct({
  /** When the first step was, as a moment in UTC. */
  startedAt: Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)),
  version: Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+$/)),
  /** The changes since that version and the commit, in a build between two versions. */
  build: Schema.optional(Schema.String.check(Schema.isPattern(/^\d{1,6}\.[0-9a-f]{9}$/))),
  mode: Schema.Literals(["live", "local-fixtures"]),
  system: Schema.String.check(Schema.isPattern(/^(macOS|Linux) [0-9.]{1,20}$/)),
  chip: Schema.Literals(["arm64", "x64", "other"]),
  /** Minutes ahead of UTC, as calendars depend on it. */
  utcOffset: Schema.Int.check(Schema.isBetween({ minimum: -900, maximum: 900 })),
  window: TraceWindow,
  /** The accounts that are on, in the order `TraceRow.account` counts them. */
  accounts: Schema.Array(TraceAccount).check(Schema.isMaxLength(60)),
  inbox: Schema.Array(TraceRow).check(Schema.isMaxLength(60)),
  steps: Schema.Array(TraceStep).check(Schema.isMaxLength(2000)),
});
export type FeedbackTrace = typeof FeedbackTrace.Type;

/** A picture as a data URL, with what should not be seen already painted over. */
export const FeedbackPicture = Schema.Struct({
  /** Ours is the one Airdust took of itself. */
  origin: Schema.Literals(["window", "added"]),
  dataUrl: Schema.String.check(
    Schema.isPattern(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/),
    Schema.isMaxLength(1_500_000),
  ),
});
export type FeedbackPicture = typeof FeedbackPicture.Type;

/** Everything that leaves this Mac when someone presses Send. */
export const FeedbackReport = Schema.Struct({
  kind: FeedbackKind,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(10_000)),
  pictures: Schema.Array(FeedbackPicture).check(Schema.isMaxLength(4)),
  trace: FeedbackTrace,
});
export type FeedbackReport = typeof FeedbackReport.Type;

/** Where a report stands. */
export const FeedbackState = Schema.Literals(["waiting", "sent", "started", "fixed", "closed"]);
export type FeedbackState = typeof FeedbackState.Type;

/** What the server says about a report. */
export const FeedbackNews = Schema.Struct({
  state: Schema.Literals(["sent", "started", "fixed", "closed"]),
  version: Schema.optional(Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+$/))),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(600))),
});
export type FeedbackNews = typeof FeedbackNews.Type;

/** A report that was sent before, or waits to be sent. */
export const FeedbackReportView = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  createdAt: Schema.Number,
  state: FeedbackState,
  /** The server will never take it as it is, so it is not sent again. */
  isRefused: Schema.optional(Schema.Boolean),
  /** The release it is fixed in. */
  version: Schema.optional(Schema.String),
  /** What was written back about it. */
  note: Schema.optional(Schema.String),
  /** Whether there is news about it that was not looked at. */
  isNews: Schema.Boolean,
});
export type FeedbackReportView = typeof FeedbackReportView.Type;
