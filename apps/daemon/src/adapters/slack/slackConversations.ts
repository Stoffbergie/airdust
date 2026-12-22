import { classifyChatProblem } from "../chatProblem.ts";
import {
  type EnterpriseFetchState,
  fetchViaClientCounts,
  fetchViaUserBoot,
} from "./slackClientFallback.ts";
import {
  type ConversationCollection,
  mergeAndParseRawRows,
  type ParsedSlackConversation,
  type RawConversationEntry,
} from "./slackConversationParser.ts";
import {
  asRecord,
  asString,
  isEnterpriseOrgSession,
  isSlackApiError,
  isSlackWorkspaceId,
  type SlackApiDeps,
  slackPostForm,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

export { type ParsedSlackConversation };

const MAX_AUTH_TEAMS_PAGES = 5;
const CONVERSATION_PAGE_SIZE = 200;
const MAX_CONVERSATION_PAGES = 10;
const CONVERSATION_TYPES = "public_channel,private_channel,im,mpim";

async function discoverAuthTeamsList(
  session: SlackWorkspaceSession,
  out: Set<string>,
  state: EnterpriseFetchState,
  deps?: SlackApiDeps,
): Promise<void> {
  let cursor = "";
  for (let page = 0; page < MAX_AUTH_TEAMS_PAGES; page += 1) {
    try {
      const params: Record<string, string> = { limit: "100" };
      if (cursor.length > 0) params["cursor"] = cursor;
      const data = await slackPostForm("auth.teams.list", session, params, deps);
      const teams = Array.isArray(data["teams"]) ? data["teams"] : [];
      for (const raw of teams) {
        const id = asString(asRecord(raw)["id"]);
        if (isSlackWorkspaceId(id)) out.add(id);
      }
      cursor = asString(asRecord(data["response_metadata"])["next_cursor"]);
      if (cursor.length === 0) return;
    } catch (err) {
      state.lastError = err;
      state.isCut ||= classifyChatProblem(err) !== "refused";
      return;
    }
  }
  state.isCut = true;
}

async function fetchRawUsersConversations(
  session: SlackWorkspaceSession,
  teamId: string | undefined,
  deps?: SlackApiDeps,
): Promise<{ readonly rows: ReadonlyArray<unknown>; readonly isCut: boolean }> {
  const params: Record<string, string> = {
    types: CONVERSATION_TYPES,
    exclude_archived: "true",
    limit: String(CONVERSATION_PAGE_SIZE),
  };
  if (teamId !== undefined && isSlackWorkspaceId(teamId)) {
    params["team_id"] = teamId;
  }
  const rows: Array<unknown> = [];
  for (let page = 0; page < MAX_CONVERSATION_PAGES; page += 1) {
    const data = await slackPostForm("users.conversations", session, params, deps);
    if (Array.isArray(data["channels"])) rows.push(...data["channels"]);
    const cursor = asString(asRecord(data["response_metadata"])["next_cursor"]);
    if (cursor.length === 0) return { rows, isCut: false };
    params["cursor"] = cursor;
  }
  return { rows, isCut: true };
}

async function fetchRowsForTeams(args: {
  readonly session: SlackWorkspaceSession;
  readonly teamIds: ReadonlyArray<string>;
  readonly state: EnterpriseFetchState;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<ReadonlyArray<RawConversationEntry>> {
  const entries: Array<RawConversationEntry> = [];
  for (const teamId of args.teamIds) {
    try {
      const listed = await fetchRawUsersConversations(args.session, teamId, args.deps);
      args.state.anySucceeded = true;
      args.state.isCut ||= listed.isCut;
      entries.push(...listed.rows.map((raw) => ({ raw, workspaceTeamId: teamId })));
    } catch (err) {
      if (isSlackApiError(err) && err.code === "ratelimited") throw err;
      args.state.lastError = err;
      const detail = err instanceof Error ? err.message : "Slack workspace sync failed.";
      args.state.teamWarnings.push(`${teamId}: ${detail}`);
    }
  }
  return entries;
}

/** Everything Slack listed, and what it left out. */
export interface SlackConversationList {
  readonly conversations: ReadonlyArray<ParsedSlackConversation>;
  readonly isCut: boolean;
  readonly warnings: ReadonlyArray<string>;
}

async function fetchBootAndDiscoveredTeams(args: {
  readonly session: SlackWorkspaceSession;
  readonly teamIds: Set<string>;
  readonly triedTeams: Set<string>;
  readonly collection: ConversationCollection;
  readonly state: EnterpriseFetchState;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<void> {
  const boot = await fetchViaUserBoot({
    session: args.session,
    fallbackTeamId: [...args.teamIds][0],
    discoveredTeams: args.teamIds,
    state: args.state,
    deps: args.deps,
  });
  if (boot.rows.length > 0 && boot.bootTeamId !== undefined) {
    args.triedTeams.add(boot.bootTeamId);
  }
  const newlyDiscovered = [...args.teamIds].filter((id) => !args.triedTeams.has(id));
  const extraRows =
    newlyDiscovered.length > 0
      ? await fetchRowsForTeams({
          session: args.session,
          teamIds: newlyDiscovered,
          state: args.state,
          deps: args.deps,
        })
      : [];
  mergeAndParseRawRows({
    session: args.session,
    entries: [...boot.rows, ...extraRows],
    collection: args.collection,
  });
}

async function fetchEnterpriseConversations(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<SlackConversationList> {
  const collection: ConversationCollection = { results: [], seen: new Set<string>() };
  const state: EnterpriseFetchState = {
    anySucceeded: false,
    isCut: false,
    lastError: undefined,
    teamWarnings: [],
  };
  const teamIds = new Set<string>(session.enterpriseTeamIds?.filter(isSlackWorkspaceId) ?? []);
  await discoverAuthTeamsList(session, teamIds, state, deps);
  const triedTeams = new Set<string>(teamIds);
  const initialRows = await fetchRowsForTeams({
    session,
    teamIds: [...teamIds],
    state,
    deps,
  });
  mergeAndParseRawRows({ session, entries: initialRows, collection });
  if (collection.results.length === 0) {
    state.isCut = true;
    await fetchBootAndDiscoveredTeams({
      session,
      teamIds,
      triedTeams,
      collection,
      state,
      deps,
    });
  }
  if (collection.results.length === 0) {
    await fetchViaClientCounts({
      session,
      fallbackTeamId: [...teamIds][0],
      collection,
      state,
      deps,
    });
  }
  if (collection.results.length === 0 && !state.anySucceeded && state.lastError !== undefined) {
    throw state.lastError;
  }
  return {
    conversations: collection.results,
    isCut: state.isCut,
    warnings: state.teamWarnings,
  };
}

/**
 * Lists Slack channels and DMs accessible to one authenticated workspace or Enterprise Grid
 * session.
 */
export async function fetchSlackConversations(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<SlackConversationList> {
  if (isEnterpriseOrgSession(session)) {
    return fetchEnterpriseConversations(session, deps);
  }
  const collection: ConversationCollection = { results: [], seen: new Set<string>() };
  const scopedTeamId =
    session.enterpriseId !== undefined && isSlackWorkspaceId(session.teamId)
      ? session.teamId
      : undefined;
  try {
    const listed = await fetchRawUsersConversations(session, scopedTeamId, deps);
    mergeAndParseRawRows({
      session,
      entries: listed.rows.map((raw) => ({ raw, workspaceTeamId: scopedTeamId })),
      collection,
    });
    if (collection.results.length > 0 || session.enterpriseId === undefined) {
      return { conversations: collection.results, isCut: listed.isCut, warnings: [] };
    }
    return await fetchEnterpriseConversations(session, deps);
  } catch (err) {
    const isMissingArg = isSlackApiError(err) && err.code === "missing_argument";
    if (isMissingArg || session.enterpriseId !== undefined) {
      return fetchEnterpriseConversations(session, deps);
    }
    throw err;
  }
}
