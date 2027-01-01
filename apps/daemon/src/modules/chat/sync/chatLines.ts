// @effect-diagnostics globalDate:off
import { findAwaitedChatOf } from "../list/chatOpenedConversations.ts";
import { buildChatContainerId } from "../store/list/chatContainerStore.ts";
import { hasChatAccountAnswered } from "./chatReach.ts";

/** A line can miss something, so an account is asked now and then whatever its line says. */
const ASK_ANYWAY_MS = 5 * 60_000;
/** An app can tell of a message a moment before it hands it out, so only a later read has it. */
const HANDED_OUT_AFTER_MS = 1900;

/** By then a connection that did not survive another network is known to be lost. */
const LOSS_SHOWS_AFTER_MS = 2 * 60_000;

/** A connection over which a chat app says by itself that there is news. */
interface ChatLine {
  readonly isOpen: () => boolean;
  readonly trustedFromMs: number;
  newsCount: number;
  /** Up to which news the list of conversations has to be read, and not only those it named. */
  listNewsAt: number;
  /** By conversation, how much news there was when it was last named, and when that was. */
  readonly named: Map<string, { readonly newsCount: number; readonly atMs: number }>;
}

/** A read, and what the line had told by the time it began. */
interface LineRead {
  readonly line: ChatLine;
  readonly newsCount: number;
  readonly startedAtMs: number;
}

/** A pass that read everything. */
interface SettledPass extends LineRead {
  readonly atMs: number;
}

const lines = new Map<string, ChatLine>();
const settledPasses = new Map<string, SettledPass>();
let forgottenCount = 0;
/** By conversation, the last time it was read while a line was open. */
const readOnLine = new Map<string, LineRead>();

/** Names the person behind an account, who has one line for every layer of a company's Slack. */
function toLineKey(accountId: string): string {
  return accountId.startsWith("slack:") ? accountId.slice(accountId.lastIndexOf(":")) : accountId;
}

function findOpenLine(accountId: string): ChatLine | undefined {
  const line = lines.get(toLineKey(accountId));
  if (line === undefined || Date.now() < line.trustedFromMs) return undefined;
  return line.isOpen() ? line : undefined;
}

function startLine(isOpen: () => boolean, trustedFromMs: number): ChatLine {
  return { isOpen, trustedFromMs, newsCount: 0, listNewsAt: 0, named: new Map() };
}

/** Goes by this line from the next complete pass on, for as long as it is open. */
export function addChatLine(accountId: string, isOpen: () => boolean): void {
  lines.set(toLineKey(accountId), startLine(isOpen, 0));
}

/** Goes by no line for a while, as one that was open on another network may be lost. */
export function distrustChatLines(): void {
  const trustedFromMs = Date.now() + LOSS_SHOWS_AFTER_MS;
  for (const [key, { isOpen }] of lines) lines.set(key, startLine(isOpen, trustedFromMs));
  settledPasses.clear();
  readOnLine.clear();
}

/** Has every account asked again, also those whose line told nothing. */
export function forgetSettledPasses(): void {
  forgottenCount += 1;
  settledPasses.clear();
}

/** What a line told of. */
export interface ChatLineNews {
  readonly externalId?: string | undefined;
  /** Whether reading that conversation again tells all there is to know. */
  readonly isOnlyThere?: boolean;
}

/** Something happened in an account, in this conversation if the line names one. */
export function noteChatLineNews(
  accountId: string,
  { externalId, isOnlyThere = false }: ChatLineNews = {},
): void {
  const line = lines.get(toLineKey(accountId));
  if (line === undefined) return;
  line.newsCount += 1;
  if (externalId !== undefined) {
    line.named.set(externalId, { newsCount: line.newsCount, atMs: Date.now() });
  }
  if (externalId === undefined || !isOnlyThere) line.listNewsAt = line.newsCount;
}

/** Whether an account tells by itself which conversations changed. */
export function hasOpenChatLine(accountId: string): boolean {
  return findOpenLine(accountId) !== undefined;
}

/** Whether the line named a conversation since that was last read. */
export function hasLineNamedChat(accountId: string, externalId: string): boolean {
  const line = findOpenLine(accountId);
  const named = line?.named.get(externalId);
  if (named === undefined) return false;
  const reads = [
    settledPasses.get(accountId),
    readOnLine.get(buildChatContainerId(accountId, externalId)),
  ];
  return !reads.some(
    (read) =>
      read !== undefined &&
      read.line === line &&
      read.newsCount >= named.newsCount &&
      read.startedAtMs - named.atMs >= HANDED_OUT_AFTER_MS,
  );
}

/** Whether a conversation was read since the line opened, so that would have named any news. */
export function wasReadOnOpenLine(accountId: string, externalId: string): boolean {
  const line = findOpenLine(accountId);
  const read = readOnLine.get(buildChatContainerId(accountId, externalId));
  return line !== undefined && read?.line === line;
}

function beginLineRead(accountId: string): LineRead | undefined {
  const line = findOpenLine(accountId);
  return line && { line, newsCount: line.newsCount, startedAtMs: Date.now() };
}

/** Begins to read a conversation. What is returned is called once that worked. */
export function beginLineChatRead(accountId: string, containerId: string): () => void {
  const read = beginLineRead(accountId);
  return () => {
    if (read !== undefined) readOnLine.set(containerId, read);
  };
}

/** Counts a conversation as read that is not wanted. */
export function skipLineChatRead(accountId: string, containerId: string): void {
  beginLineChatRead(accountId, containerId)();
}

/**
 * Begins a pass. What is returned is called when that read everything and found nothing new. It
 * does not count when every account has to be asked again since.
 */
export function beginLinePass(accountId: string): () => void {
  const read = beginLineRead(accountId);
  const countBefore = forgottenCount;
  return () => {
    if (read === undefined || countBefore !== forgottenCount) return;
    settledPasses.set(accountId, { ...read, atMs: Date.now() });
  };
}

/**
 * The conversations to read again, when those are all that has news since a pass read everything.
 * Nothing when the account has to be asked for its list.
 */
export function listChatsWithLineNews(accountId: string): ReadonlyArray<string> | undefined {
  const line = findOpenLine(accountId);
  const settled = settledPasses.get(accountId);
  if (line === undefined || settled?.line !== line) return undefined;
  const isListKnown =
    line.listNewsAt <= settled.newsCount &&
    Date.now() - settled.atMs < ASK_ANYWAY_MS &&
    hasChatAccountAnswered(accountId) &&
    findAwaitedChatOf(accountId) === undefined;
  if (!isListKnown) return undefined;
  return [...line.named.keys()].filter((externalId) => hasLineNamedChat(accountId, externalId));
}

/** Whether there is nothing to ask an account, as its line was open and told nothing since. */
export function isChatAccountQuiet(accountId: string): boolean {
  return listChatsWithLineNews(accountId)?.length === 0;
}
