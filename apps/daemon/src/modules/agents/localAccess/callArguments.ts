// @effect-diagnostics globalDate:off extendsNativeError:off
import { readMarkdown } from "@airdust/shared/writing/writtenMarkdown";
import { isPlainWritten, toPlainText } from "@airdust/shared/writing/writtenText";

import type { ReadRequest } from "../scoped/ScopedItem.ts";
import type { Page } from "../scoped/scopedPages.ts";
import type { AgentText } from "../store/drafts/agentDraftRow.ts";

const LIST_LIMIT = { usual: 50, most: 200 };
const MAX_MESSAGES = 50;
/** More than the letters of the largest file that is read. */
const MAX_COUNT = 10_000_000;
const MAX_MESSAGE_LENGTH = 50_000;

/** The arguments of a call, as the assistant gave them. */
export type CallArguments = Readonly<Record<string, unknown>>;

/** Says what is wrong with an argument, in words the assistant can act on. */
export class ArgumentError extends Error {}

/** Refuses arguments an operation does not have, so that none is ignored without a word. */
export function refuseUnknownArguments(params: CallArguments, known: ReadonlyArray<string>): void {
  const unknown = Object.keys(params).filter((key) => !known.includes(key));
  if (unknown.length === 0) return;
  const rest = known.length === 0 ? "It takes no arguments" : `Use only ${known.join(", ")}`;
  throw new ArgumentError(`There is no ${unknown.join(", ")} here. ${rest}`);
}

export function readExactText(params: CallArguments, key: string): string {
  const value = params[key] ?? "";
  if (typeof value !== "string") throw new ArgumentError(`${key} has to be text`);
  return value;
}

export function readText(params: CallArguments, key: string): string {
  return readExactText(params, key).trim();
}

/** Reads what a reply or message says, and how the marks in it have it look. */
export function readMessageText(params: CallArguments): AgentText {
  const text = readExactText(params, "text").replace(/\r\n?/g, "\n");
  requireShort(text);
  const written = readMarkdown(text);
  const hasWords = written.some(({ spans }) => spans.some((span) => span.text.trim() !== ""));
  if (!hasWords) throw new ArgumentError("Give the text of the message");
  if (isPlainWritten(written)) return { text };
  return { text: toPlainText(written, { withAddresses: true }), written };
}

/** Reads which files go with a message, by the ids they got when they were handed over. */
export function readFileIds(params: CallArguments): ReadonlyArray<string> {
  const ids = params["files"] ?? [];
  if (Array.isArray(ids) && ids.every((id) => typeof id === "string")) return ids;
  throw new ArgumentError("files has to be a list of ids that airdust attach gave");
}

/** Refuses a text that is longer than a person would read. */
export function requireShort(text: string): string {
  if (text.length <= MAX_MESSAGE_LENGTH) return text;
  throw new ArgumentError("This message is too long. Keep it under 50,000 characters");
}

/** Reads the id a call cannot do without. */
export function readId(params: CallArguments, purpose: string): string {
  const id = readText(params, "id");
  if (id !== "") return id;
  throw new ArgumentError(`Give the id of ${purpose}. look gives ids`);
}

function readCount(params: CallArguments, key: string, least: number): number | undefined {
  const value = params[key] ?? undefined;
  if (value === undefined) return undefined;
  if (typeof value === "number" && value > MAX_COUNT) {
    throw new ArgumentError(`${key} can be ${String(MAX_COUNT)} at most`);
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= least) return value;
  throw new ArgumentError(`${key} has to be a whole number, ${String(least)} or more`);
}

/** Reads an argument that is on or off, and off when it is not given. */
export function readSwitch(params: CallArguments, key: string): boolean {
  const value = params[key] ?? false;
  if (typeof value !== "boolean") throw new ArgumentError(`${key} has to be true or false`);
  return value;
}

function isCalendarDay(day: string): boolean {
  const timestampMs = Date.parse(day);
  return !Number.isNaN(timestampMs) && new Date(timestampMs).toISOString().startsWith(day);
}

/** Reads how many to give at most. */
export function readLimitedCount(
  params: CallArguments,
  { usual, most }: { readonly usual: number; readonly most: number },
): number {
  return Math.min(most, readCount(params, "limit", 1) ?? usual);
}

/** Reads which part of a list to give. */
export function readPage(params: CallArguments): Page {
  return {
    offset: readCount(params, "offset", 0) ?? 0,
    limit: readLimitedCount(params, LIST_LIMIT),
  };
}

/** Reads what to open, and which part of it. */
export function readRequest(params: CallArguments): ReadRequest {
  const limit = readCount(params, "limit", 1);
  return {
    id: readId(params, "what to read"),
    offset: readCount(params, "offset", 0),
    limit: limit && Math.min(MAX_MESSAGES, limit),
    isFull: readSwitch(params, "full"),
  };
}

/** Reads an optional date in local time. */
export function readDate(params: CallArguments, key: string): number | undefined {
  const text = String(params[key] ?? "").trim();
  if (text.length === 0) return undefined;
  const [, day, time = "T00:00"] = /^(\d{4}-\d{2}-\d{2})(T.+)?$/.exec(text) ?? [];
  const date = day !== undefined && isCalendarDay(day) ? Date.parse(day + time) : Number.NaN;
  if (Number.isNaN(date)) {
    throw new ArgumentError(`${key} has to be a date like 2026-12-08 or 2026-12-08T14:00`);
  }
  return date;
}

/** Reads an optional argument that has to be one of a few words. */
export function readChoice<Choice extends string>(
  params: CallArguments,
  key: string,
  choices: ReadonlyArray<Choice>,
): Choice | undefined {
  const value = params[key] ?? undefined;
  if (value === undefined) return undefined;
  const choice = choices.find((one) => one === value);
  if (choice === undefined)
    throw new ArgumentError(`${key} has to be one of ${choices.join(", ")}`);
  return choice;
}
