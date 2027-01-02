// @effect-diagnostics globalDate:off
import type { FeedbackTrace, TraceReason, TraceStep } from "@airdust/contracts";

import { nameVersion } from "../../window/nameVersion.ts";

/** What a step says, with `{item}` where the made-up code of an item goes. */
const SENTENCES: Readonly<Record<string, string>> = {
  "mail.getDetail": "You opened mail {item}",
  "chat.getStream": "You opened chat {item}",
  "chat.getThread": "You opened a thread in chat {item}",
  "chat.markRead": "You read chat {item}",
  "chat.stageMessage": "You wrote in chat {item}",
  "chat.toggleReaction": "You reacted in chat {item}",
  "inbox.settle": "You settled {item}",
  "inbox.archive": "You archived {item}",
  "inbox.delete": "You deleted {item}",
  "inbox.snooze": "You snoozed {item}",
  "inbox.flag": "You flagged {item}",
  "inbox.undo": "You took back what you did with {item}",
  "inbox.putBack": "You undid what you did in the list",
  "inbox.markRead": "You read {item}",
  "inbox.markUnread": "You marked {item} as unread",
  "inbox.moveToFolder": "You moved {item} to a folder",
  "calendar.getEvent": "You opened event {item}",
  "calendar.listDays": "Airdust read the days of your calendar",
  "calendar.setRsvp": "You answered event {item}",
  "calendar.upsertEvent": "You saved an event",
  "mail.stageReply": "You wrote a reply to {item}",
  "mail.stageNew": "You wrote a mail",
  "search.query": "You searched",
  "search.answer": "You asked a question in search",
  "search.preview": "You looked at a result in search",
  "search.channelsLatest": "You looked through the channels",
  "workspace.snapshot": "The window looked for changes",
  archive: "Asked Apple Mail to archive {item}",
  trash: "Asked Apple Mail to delete {item}",
  folder: "Asked Apple Mail to move {item}",
  markRead: "Asked Apple Mail to mark {item} as read",
  markUnread: "Asked Apple Mail to mark {item} as unread",
  online: "There was a connection again",
  offline: "The connection was lost",
};

const OPENING_QUESTIONS = new Set(["mail.getDetail", "chat.getStream", "calendar.getEvent"]);
const BACKGROUND_QUESTIONS = new Set(["workspace.snapshot", "calendar.listDays"]);

const REASONS: Readonly<Record<TraceReason, string>> = {
  timeout: "no answer",
  refused: "refused",
  offline: "no connection",
  "not-found": "not found",
  closed: "not open",
  denied: "not allowed",
  other: "failed",
};

function spellOut(name: string): string {
  return name
    .replaceAll(/[._-]/g, " ")
    .replaceAll(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
}

function findItem(step: TraceStep): string {
  const code = Object.values(step.with ?? {}).find((value) => value.startsWith("#"));
  return code?.slice(1) ?? "something";
}

function writeSentence(step: TraceStep): string {
  const { kind, name } = step;
  if (kind === "click") return `You clicked a ${spellOut(name)}`;
  if (kind === "key") return `You pressed ${spellOut(name)}`;
  if (kind === "crash") return "Something broke in the window";
  if (kind === "read") return `Airdust read ${spellOut(name)}`;
  if (kind === "send") return `Airdust sent a ${spellOut(name)}`;
  const sentence = SENTENCES[name];
  if (sentence !== undefined) return sentence.replace("{item}", findItem(step));
  return `Airdust asked itself: ${spellOut(name)}`;
}

/** Whether a step is something a window does all day, or a click whose outcome is a step as well. */
function isMinorStep({ kind, name }: TraceStep): boolean {
  if (kind === "click" || kind === "key") return true;
  const isUnnamed = kind === "ask" && !Object.hasOwn(SENTENCES, name);
  return isUnnamed || BACKGROUND_QUESTIONS.has(name);
}

/** Whether the window only read again what was open already. */
function isReadAgain(steps: ReadonlyArray<TraceStep>, index: number): boolean {
  const step = steps[index];
  if (step === undefined || !OPENING_QUESTIONS.has(step.name)) return false;
  const earlier = steps.slice(0, index).findLast(({ name }) => OPENING_QUESTIONS.has(name));
  if (earlier?.failed !== undefined) return false;
  return earlier?.name === step.name && findItem(earlier) === findItem(step);
}

function writeDetail({ failed, ms = 0, times = 1 }: TraceStep): string {
  const time = ms >= 1000 ? `${String(Math.round(ms / 100) / 10)} s` : `${String(ms)} ms`;
  return [
    failed === undefined ? "" : REASONS[failed],
    times > 1 ? `${String(times)} times` : "",
    ms > 0 ? time : "",
  ]
    .filter((part) => part !== "")
    .join(", ");
}

/** A step in words. */
export interface TraceLine {
  readonly id: string;
  readonly time: string;
  readonly text: string;
  readonly detail: string;
  readonly hasFailed: boolean;
  /** Left out of the short list. */
  readonly isMinor: boolean;
}

export function writeTraceLines(trace: FeedbackTrace): Array<TraceLine> {
  const startedAt = Date.parse(trace.startedAt);
  return trace.steps.map((step, index) => ({
    id: String(index),
    time: new Date(startedAt + step.at).toLocaleTimeString("en-GB"),
    text: writeSentence(step),
    detail: writeDetail(step),
    hasFailed: step.failed !== undefined,
    isMinor: step.failed === undefined && (isMinorStep(step) || isReadAgain(trace.steps, index)),
  }));
}

const SOURCE_NAMES = {
  mail: "Mail",
  teams: "Teams",
  slack: "Slack",
  whatsapp: "WhatsApp",
  calendar: "Calendar",
  notes: "Notes",
  reminders: "Reminders",
  safari: "Safari",
} as const;

/** Tells about this Mac and its accounts, as far as a report does. */
export function describeMac({ version, build, system, chip, accounts }: FeedbackTrace): string {
  const chipName = chip === "arm64" ? ", Apple silicon" : "";
  const counted = Object.entries(SOURCE_NAMES).flatMap(([source, name]) => {
    const count = accounts.filter((account) => account.source === source).length;
    if (count === 0) return [];
    return count === 1 ? name : `${name} (${String(count)} accounts)`;
  });
  return `${nameVersion(version, build)}, ${system}${chipName}. ${counted.join(", ")}.`;
}
