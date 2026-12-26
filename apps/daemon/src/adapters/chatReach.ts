// @effect-diagnostics globalDate:off
import { type ChatProblemKind, classifyChatProblem, readRetryAfterMs } from "./chatProblem.ts";

/** Whether each tenant or workspace answered the last time it was asked. */
const answeredByAccount = new Map<string, boolean>();
const pausedUntilMs = new Map<string, number>();
let isPaused = false;

/** Remembers whether an account answered at all, whatever it said. */
export function noteChatReach(accountId: string, hasAnswered: boolean): void {
  answeredByAccount.set(accountId, hasAnswered);
}

/** Forgets the accounts of a source that are not asked anymore, as their last answer says nothing. */
export function keepChatReach(source: string, askedAccountIds: ReadonlyArray<string>): void {
  for (const accountId of answeredByAccount.keys()) {
    const isAsked = !accountId.startsWith(`${source}:`) || askedAccountIds.includes(accountId);
    if (!isAsked) answeredByAccount.delete(accountId);
  }
}

export function hasChatAccountAnswered(accountId: string): boolean {
  return answeredByAccount.get(accountId) === true;
}

/** What answered on one network says nothing about the next. */
export function forgetChatReach(): void {
  answeredByAccount.clear();
}

/** Whether any account answered the last time it was asked. */
export function readChatReach(): "answered" | "silent" | "unasked" {
  if (answeredByAccount.size === 0) return "unasked";
  return [...answeredByAccount.values()].includes(true) ? "answered" : "silent";
}

/** Stops or resumes all requests to Teams and Slack, for as long as Airdust is offline. */
export function pauseChatRequests(shouldPause: boolean): void {
  if (shouldPause === isPaused) return;
  isPaused = shouldPause;
  answeredByAccount.clear();
}

export function areChatRequestsPaused(): boolean {
  return isPaused;
}

/** Whether Airdust is offline, or the provider asked to be left alone for now. */
export function isChatAccountPaused(accountId: string): boolean {
  return isPaused || Date.now() < (pausedUntilMs.get(accountId) ?? 0);
}

/** Whether the provider ever asked to be left alone. */
export function wasChatAccountLimited(accountId: string): boolean {
  return pausedUntilMs.has(accountId);
}

/** Sorts a failed call, and leaves the account alone for as long as its provider asked for. */
export function noteChatProblem(accountId: string, err: unknown): ChatProblemKind {
  const kind = classifyChatProblem(err);
  if (kind === "rate_limited") pausedUntilMs.set(accountId, Date.now() + readRetryAfterMs(err));
  return kind;
}
