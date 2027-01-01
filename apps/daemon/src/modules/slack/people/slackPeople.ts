import { asRecord, asString } from "../../../formats/jsonValue.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type {
  ChatConversationRef,
  ChatDriver,
  ChatMemberIds,
  ChatPersonFacts,
  PeopleQuestion,
} from "../../chat/sync/chatDriver.ts";
import { isPersonUnknown } from "../../chat/sync/chatProblem.ts";
import {
  cacheSlackUserName,
  readSlackPersonName,
  requestSlackUser,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";
import { fetchSlackGroupsToMention } from "./slackGroupsToMention.ts";
import { createSlackGroupReader } from "./slackMentionedGroup.ts";
import { fetchSlackPicture } from "./slackPicture.ts";
import { fetchSlackPresence } from "./slackPresence.ts";
import { fetchSlackStatus } from "./slackStatus.ts";

const PAGE_SIZE = "1000";
const MAX_MEMBER_PAGES = 5;
const MAX_DIRECTORY_PAGES = 5;
/** Asking for one person at a time takes too long for more people than this. */
const MAX_SINGLE_LOOKUPS = 20;
/** Slack does not call its own helper a bot. */
const SLACKBOT_ID = "USLACKBOT";

/**
 * Reads one kind of thing page by page, as many as allowed and until `onPage` returns true. Returns
 * whether those were all.
 */
async function readPages(
  request: Omit<Parameters<typeof slackPostForWorkspace>[0], "deps"> & {
    readonly field: string;
    readonly maxPages: number;
    readonly onPage: (rows: ReadonlyArray<unknown>) => boolean;
  },
  deps?: SlackApiDeps,
): Promise<boolean> {
  const { field, maxPages, onPage, ...call } = request;
  let cursor = "";
  for (let page = 0; page < maxPages; page += 1) {
    const params = { ...call.params, limit: PAGE_SIZE, ...(cursor.length > 0 ? { cursor } : {}) };
    const data = await slackPostForWorkspace({ ...call, params, deps });
    const list = data[field];
    const hasEnough = Array.isArray(list) && onPage(list);
    cursor = asString(asRecord(data["response_metadata"])["next_cursor"]);
    if (cursor.length === 0) return true;
    if (hasEnough) return false;
  }
  return false;
}

/** Lists who is in a Slack conversation. */
async function fetchSlackMemberIds(
  session: SlackWorkspaceSession,
  channel: ChatConversationRef,
  deps?: SlackApiDeps,
): Promise<ChatMemberIds> {
  const personIds: Array<string> = [];
  const isComplete = await readPages(
    {
      method: "conversations.members",
      field: "members",
      maxPages: MAX_MEMBER_PAGES,
      onPage: (rows) => {
        personIds.push(...rows.map(asString));
        return false;
      },
      session,
      params: { channel: channel.externalId },
      workspaceTeamId: channel.workspaceTeamId,
    },
    deps,
  );
  return { personIds, isComplete };
}

function readPerson(session: SlackWorkspaceSession, rawUser: unknown): ChatPersonFacts {
  const user = asRecord(rawUser);
  const profile = asRecord(user["profile"]);
  const personId = asString(user["id"]);
  const name = readSlackPersonName(rawUser);
  cacheSlackUserName(session.teamId, personId, name);
  return {
    personId,
    name,
    role: asString(profile["title"]),
    email: asString(profile["email"]),
    isBot: user["is_bot"] === true || personId === SLACKBOT_ID,
  };
}

/** Finds people in the list of everyone, and takes those it found out of the ones to look for. */
async function findInDirectory(
  session: SlackWorkspaceSession,
  userIds: Set<string>,
  { workspaceTeamId, onFound }: PeopleQuestion,
  deps?: SlackApiDeps,
): Promise<void> {
  const takeFound = (users: ReadonlyArray<unknown>) => {
    const people = users
      .map((user) => readPerson(session, user))
      .filter(({ personId, name }) => userIds.has(personId) && name.length > 0);
    onFound(people);
    for (const { personId } of people) userIds.delete(personId);
    return userIds.size === 0;
  };
  await readPages(
    {
      method: "users.list",
      field: "members",
      maxPages: MAX_DIRECTORY_PAGES,
      onPage: takeFound,
      session,
      params: {},
      workspaceTeamId,
    },
    deps,
  );
}

/** Reads who people are: a few of them one by one, more of them from the list of everyone. */
async function fetchSlackPeople(
  session: SlackWorkspaceSession,
  personIds: ReadonlyArray<string>,
  question: PeopleQuestion,
  deps?: SlackApiDeps,
): Promise<void> {
  const { workspaceTeamId, onFound } = question;
  const userIds = new Set(personIds.map((id) => id.toUpperCase()));
  if (userIds.size > MAX_SINGLE_LOOKUPS) await findInDirectory(session, userIds, question, deps);
  for (const userId of [...userIds].slice(0, MAX_SINGLE_LOOKUPS)) {
    try {
      const { user } = await requestSlackUser(session, userId, deps, workspaceTeamId);
      onFound([readPerson(session, user)]);
    } catch (err) {
      if (!isPersonUnknown(err)) throw err;
    }
  }
}

/** Reads the people of a workspace: who is where, who they are, how they look, if they are there. */
export function createSlackPeopleReader(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Pick<
  ChatDriver,
  | "fetchMemberIds"
  | "fetchMentionedGroup"
  | "fetchMentionGroups"
  | "fetchPeople"
  | "fetchPicture"
  | "fetchPresence"
  | "fetchStatus"
> {
  return {
    ...createSlackGroupReader(store, session, deps),
    fetchMemberIds: (channel) => fetchSlackMemberIds(session, channel, deps),
    fetchMentionGroups: (workspaceTeamId) =>
      fetchSlackGroupsToMention(session, workspaceTeamId, deps),
    fetchPeople: (userIds, question) => fetchSlackPeople(session, userIds, question, deps),
    fetchPicture: (userId, workspaceTeamId) =>
      fetchSlackPicture(session, userId, deps, workspaceTeamId),
    fetchPresence: (userIds, question) => fetchSlackPresence(session, userIds, question, deps),
    fetchStatus: (userId, workspaceTeamId) =>
      fetchSlackStatus(session, { userId: userId.toUpperCase(), workspaceTeamId }, deps),
  };
}
