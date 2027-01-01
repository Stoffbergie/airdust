import * as Schema from "effect/Schema";

import { KnownFailure } from "@airdust/shared/knownFailure";

import { isTeamsApiError } from "./teams/teamsHttp.ts";

/** Why Teams or Slack could not be read. `denied` means macOS withheld the Keychain entry. */
export type ChatProblemKind = "denied" | "signed_out" | "rate_limited" | "unreachable" | "refused";

/** What an error of a chat app means, as told by the app itself. */
export interface ChatAppProblem {
  readonly kind: ChatProblemKind;
  /** The app does not know this person, which it also says when asked in the wrong workspace. */
  readonly isPersonUnknown?: boolean | undefined;
  readonly isTooOldToChange?: boolean | undefined;
  /** The answer was neither a result nor an error, so it explains nothing. */
  readonly isUnreadable?: boolean | undefined;
}

/** An error that an app answered with, thrown by its module. */
export interface ChatAppError extends Error {
  readonly appProblem: ChatAppProblem;
  readonly retryAfterMs?: number | undefined;
}

const DEFAULT_RETRY_AFTER_MS = 30_000;

function isChatAppError(err: unknown): err is ChatAppError {
  return err instanceof Error && "appProblem" in err;
}

/** Sorts a failed provider call into what it means for the person. */
export function classifyChatProblem(err: unknown): ChatProblemKind {
  if (isChatAppError(err)) return err.appProblem.kind;
  if (isTeamsApiError(err)) {
    if (err.status === 401) return "signed_out";
    if (err.status === 429) return "rate_limited";
    const isRefused = err.status >= 400 && err.status < 500 && err.status !== 408;
    return isRefused ? "refused" : "unreachable";
  }
  return "unreachable";
}

/** Whether the sign-in itself stopped working, and not just one Teams service refused it. */
export function isSignInGone(err: unknown): boolean {
  if (isTeamsApiError(err) && err.operation !== "sign-in") return false;
  return classifyChatProblem(err) === "signed_out";
}

/** Whether Teams said that there is no such person or thing, and did not just refuse. */
export function isNotFound(err: unknown): boolean {
  return isTeamsApiError(err) && err.status === 404;
}

/** Whether the app does not know a person, which it also says when asked in the wrong workspace. */
export function isPersonUnknown(err: unknown): boolean {
  return isChatAppError(err) && err.appProblem.isPersonUnknown === true;
}

/** Whether the app no longer lets a message be changed. */
export function isTooOldToChange(err: unknown): boolean {
  return isChatAppError(err) && err.appProblem.isTooOldToChange === true;
}

/** Thrown when a file is not handed out, or there is no sign-in to ask for it with. */
export class FileRefusedError extends Schema.TaggedError<FileRefusedError>()("FileRefusedError", {
  message: Schema.String,
  /** False when only this address gave nothing, such as a picture nobody can make of the file. */
  isAccessGone: Schema.Boolean,
}) {}

/** Whether a file was not handed out. That goes for a copy of it too. */
export const isFileRefusedError = Schema.is(FileRefusedError);

/** Whether Teams or Slack answered at all, as opposed to a lost connection. */
export function didProviderAnswer(err: unknown): boolean {
  return isChatAppError(err) || isTeamsApiError(err) || isFileRefusedError(err);
}

/** Whether a request got no answer because of the connection, and not because of what came back. */
export function isConnectionLost(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const { cause, name } = err;
  return (
    name === "TimeoutError" || (typeof cause === "object" && cause !== null && "code" in cause)
  );
}

/** How long the provider asked to be left alone. */
export function readRetryAfterMs(err: unknown): number {
  const asked = isChatAppError(err) || isTeamsApiError(err) ? err.retryAfterMs : undefined;
  return asked ?? DEFAULT_RETRY_AFTER_MS;
}

/** Whether the answer of an app or the connection explains it, and not a fault of Airdust. */
export function isExplained(err: unknown): boolean {
  if (isChatAppError(err) && err.appProblem.isUnreadable === true) return false;
  return err instanceof KnownFailure || didProviderAnswer(err) || isConnectionLost(err);
}
