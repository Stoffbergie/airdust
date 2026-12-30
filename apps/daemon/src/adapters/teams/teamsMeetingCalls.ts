// @effect-diagnostics globalDate:off
import type { MeetingCall } from "../../store/meetingCalls.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { isChatAccountPaused, noteChatProblem } from "../chatReach.ts";
import { isChatAccountOn } from "../chatSourceSync.ts";
import { asString } from "../jsonValue.ts";
import { NO_MESSAGE, readMeeting } from "./calls/meeting.ts";
import { ensureTeamsSession, fetchTeamsRows } from "./teamsApi.ts";
import { isTeamsApiError, type TeamsApiError } from "./teamsHttp.ts";
import { readTeamsMessageMs } from "./teamsParser.ts";
import { discoverUnlockedTeamsAccounts, isTeamsSessionUnlocked } from "./tokenStore.ts";

const CALL_MESSAGE = "Event/Call";
const ENDED = "<ended/>";

type TeamsRows = Awaited<ReturnType<typeof fetchTeamsRows>>;

/** What a look told: the call, that the chat went on too long since, or nothing at all. */
type MeetingCallLook = MeetingCall | "further-back" | undefined;

/** The account that can read the chat of a meeting, by that chat. */
const readers = new Map<string, string>();
/** Until when not to ask again for a chat that no account may read. */
const refusedUntilMs = new Map<string, number>();
const ASK_AGAIN_AFTER_MS = 5 * 60_000;

/** Whether a sign-in may not read a chat, so that asking again soon gives the same. */
const isRefusal = ({ operation, status }: TeamsApiError) =>
  operation === "messages" && (status === 403 || status === 404);

/**
 * Reads from the newest messages in the chat of a meeting whether its last call began and ended,
 * unless that is further back.
 */
function readMeetingCall({ rows, olderUrl }: TeamsRows, seenIn: string): MeetingCallLook {
  const calls = rows
    .filter((row) => row["messagetype"] === CALL_MESSAGE)
    .map((row) => ({ atMs: readTeamsMessageMs(row), content: asString(row["content"]) }))
    .toSorted((a, b) => b.atMs - a.atMs);
  const [last] = calls;
  if (last === undefined) return olderUrl === "" ? { seenIn } : "further-back";
  const isOver = last.content.includes(ENDED);
  const lastStart = calls.find(({ content }) => !content.includes(ENDED));
  return { startedAtMs: lastStart?.atMs, endedAtMs: isOver ? last.atMs : undefined, seenIn };
}

/** Lists who can be asked about a meeting: whoever could tell before goes first. */
function listReaders(store: StoreDb, threadId: string) {
  const reader = readers.get(threadId);
  return discoverUnlockedTeamsAccounts()
    .filter(({ accountId }) => isChatAccountOn(store, accountId))
    .toSorted((a, b) => Number(b.accountId === reader) - Number(a.accountId === reader));
}

/** Finds the chat to look in. A post in a channel shares its place with other meetings. */
function findChat(chatLink: string): string | undefined {
  const place = readMeeting(chatLink)?.groupChat;
  return place?.messageId === NO_MESSAGE ? place.threadId : undefined;
}

/**
 * Finds out whether the call of a meeting is on by reading the chat of the meeting. Nobody sees
 * that, unlike going in. Gives nothing for a meeting whose chat no sign-in can read.
 */
export async function lookAtMeetingCall(
  store: StoreDb,
  chatLink: string,
): Promise<MeetingCallLook> {
  const threadId = findChat(chatLink);
  if (threadId === undefined || !isTeamsSessionUnlocked()) return undefined;
  if (Date.now() < (refusedUntilMs.get(threadId) ?? 0)) return undefined;
  const accounts = listReaders(store, threadId);
  let refusals = 0;
  for (const { accountId, tenantId, oid } of accounts) {
    if (isChatAccountPaused(accountId)) continue;
    try {
      const page = await fetchTeamsRows(await ensureTeamsSession(tenantId, oid), threadId);
      readers.set(threadId, accountId);
      return readMeetingCall(page, accountId);
    } catch (err) {
      noteChatProblem(accountId, err);
      if (isTeamsApiError(err) && isRefusal(err)) refusals += 1;
    }
  }
  const isRefusedByAll = accounts.length > 0 && refusals === accounts.length;
  if (isRefusedByAll) refusedUntilMs.set(threadId, Date.now() + ASK_AGAIN_AFTER_MS);
  return undefined;
}
