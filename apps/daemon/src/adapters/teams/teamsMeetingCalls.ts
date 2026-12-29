import type { MeetingCall } from "../../store/meetingCalls.ts";
import { asString } from "../jsonValue.ts";
import { readMeeting } from "./calls/meeting.ts";
import { ensureTeamsSession, fetchTeamsRows, type TeamsAuthSession } from "./teamsApi.ts";
import { isTeamsApiError, type TeamsApiError } from "./teamsHttp.ts";
import { readTeamsMessageMs } from "./teamsParser.ts";
import { discoverUnlockedTeamsAccounts, isTeamsSessionUnlocked } from "./tokenStore.ts";

const CALL_MESSAGE = "Event/Call";
const ENDED = "<ended/>";

type TeamsRows = Awaited<ReturnType<typeof fetchTeamsRows>>;

/** The sign-in that can read the chat of a meeting, by that chat, or `null` when none can. */
const readers = new Map<string, TeamsAuthSession | null>();

/** Whether a sign-in may not read a chat, so that asking again gives the same. */
const isRefusal = ({ status }: TeamsApiError) => status === 403 || status === 404;

/**
 * Reads from the newest messages in the chat of a meeting whether its last call began and ended.
 * Gives nothing when that is further back.
 */
function readMeetingCall({ rows, olderUrl }: TeamsRows): MeetingCall | undefined {
  const calls = rows
    .filter((row) => row["messagetype"] === CALL_MESSAGE)
    .map((row) => ({ atMs: readTeamsMessageMs(row), content: asString(row["content"]) }))
    .toSorted((a, b) => b.atMs - a.atMs);
  const [last] = calls;
  if (last === undefined) return olderUrl === "" ? {} : undefined;
  const isOver = last.content.includes(ENDED);
  const lastStart = calls.find(({ content }) => !content.includes(ENDED));
  return { startedAtMs: lastStart?.atMs, endedAtMs: isOver ? last.atMs : undefined };
}

/** Lists who can be asked about a meeting: whoever could tell before, or everyone signed in. */
function listReaders(threadId: string) {
  const known = readers.get(threadId);
  if (known === null) return [];
  return known === undefined ? discoverUnlockedTeamsAccounts() : [known];
}

async function signIn(
  accounts: ReturnType<typeof listReaders>,
): Promise<ReadonlyArray<TeamsAuthSession>> {
  const sessions = await Promise.allSettled(
    accounts.map(({ tenantId, oid }) => ensureTeamsSession(tenantId, oid)),
  );
  return sessions.flatMap((session) => (session.status === "fulfilled" ? [session.value] : []));
}

/**
 * Finds out whether the call of a meeting is on by reading the chat of the meeting. Nobody sees
 * that, unlike going in. Gives nothing for a meeting whose chat no sign-in can read.
 */
export async function lookAtMeetingCall(chatLink: string): Promise<MeetingCall | undefined> {
  const threadId = readMeeting(chatLink)?.groupChat?.threadId;
  if (threadId === undefined || !isTeamsSessionUnlocked()) return undefined;
  const accounts = listReaders(threadId);
  const sessions = await signIn(accounts);
  let refusals = 0;
  for (const session of sessions) {
    try {
      const page = await fetchTeamsRows(session, threadId);
      readers.set(threadId, session);
      return readMeetingCall(page);
    } catch (err) {
      if (isTeamsApiError(err) && isRefusal(err)) refusals += 1;
    }
  }
  if (accounts.length > 0 && refusals === accounts.length) readers.set(threadId, null);
  return undefined;
}
