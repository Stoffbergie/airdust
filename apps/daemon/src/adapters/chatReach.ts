// @effect-diagnostics globalDate:off
import type { LastRead } from "../store/accountReadState.ts";
import {
  type ChatProblemKind,
  classifyChatProblem,
  didProviderAnswer,
  readRetryAfterMs,
} from "./chatProblem.ts";
import { reportSyncError } from "./syncAllProviders.ts";

/** Whether what this id belongs to is read from this Mac, which takes no connection. */
export function isReadOnThisMac(id: string): boolean {
  return id.startsWith("whatsapp");
}

/** Whether each tenant or workspace answered the last time it was asked. */
const answeredByAccount = new Map<string, boolean>();
/** When everything new in an account was last read, since Airdust started. */
const readAtMsByAccount = new Map<string, number>();
/** When an account was last read, also without knowing whether that was everything new. */
const partlyReadAtMsByAccount = new Map<string, number>();
const pausedUntilMs = new Map<string, number>();
let isPaused = false;

/** Remembers whether an account answered at all, whatever it said. */
export function noteChatReach(accountId: string, hasAnswered: boolean): void {
  answeredByAccount.set(accountId, hasAnswered);
}

export function noteChatRead(accountId: string): void {
  readAtMsByAccount.set(accountId, Date.now());
}

export function noteChatPartlyRead(accountId: string): void {
  partlyReadAtMsByAccount.set(accountId, Date.now());
}

export function readChatLastRead(accountId: string): LastRead {
  return {
    atMs: readAtMsByAccount.get(accountId),
    partlyAtMs: partlyReadAtMsByAccount.get(accountId),
  };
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

/** Whether any account that needs a connection answered the last time it was asked. */
export function readChatReach(): "answered" | "silent" | "unasked" {
  const answers = [...answeredByAccount].filter(([accountId]) => !isReadOnThisMac(accountId));
  if (answers.length === 0) return "unasked";
  return answers.some(([, hasAnswered]) => hasAnswered) ? "answered" : "silent";
}

/** Stops or resumes all requests to Teams and Slack, for as long as Airdust is offline. */
export function pauseChatRequests(shouldPause: boolean): void {
  if (shouldPause === isPaused) return;
  isPaused = shouldPause;
  answeredByAccount.clear();
}

/** Whether Airdust is offline, which does not matter to a source or chat read from this Mac. */
export function areChatRequestsPaused(id = ""): boolean {
  return isPaused && !isReadOnThisMac(id);
}

/** Whether Airdust is offline, or the provider asked to be left alone for now. */
export function isChatAccountPaused(accountId: string): boolean {
  return areChatRequestsPaused(accountId) || Date.now() < (pausedUntilMs.get(accountId) ?? 0);
}

/** Whether the provider ever asked to be left alone. */
export function wasChatAccountLimited(accountId: string): boolean {
  return pausedUntilMs.has(accountId);
}

/**
 * Sorts a failed call, and leaves the account alone for as long as its provider asked for. WhatsApp
 * is read from this Mac, so a failure there is no lost connection and goes in the log.
 */
export function noteChatProblem(accountId: string, err: unknown): ChatProblemKind {
  const kind = classifyChatProblem(err);
  const isLocalRead = isReadOnThisMac(accountId) && !didProviderAnswer(err);
  if (isLocalRead) reportSyncError("whatsapp", err);
  if (kind === "rate_limited") {
    const untilMs = Math.max(pausedUntilMs.get(accountId) ?? 0, Date.now() + readRetryAfterMs(err));
    pausedUntilMs.set(accountId, untilMs);
  }
  return kind;
}
