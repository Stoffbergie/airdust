import {
  type EnterpriseFetchState,
  fetchViaClientCounts,
  fetchViaUserBoot,
} from "./slackClientFallback.ts";
import {
  appendParsedRows,
  type ConversationCollection,
  MAX_CONVERSATIONS_FETCH,
  mergeAndParseRawBuckets,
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
      return;
    }
  }
}

async function fetchRawUsersConversations(
  session: SlackWorkspaceSession,
  teamId: string | undefined,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<unknown>> {
  const params: Record<string, string> = {
    types: CONVERSATION_TYPES,
    exclude_archived: "true",
    limit: String(MAX_CONVERSATIONS_FETCH),
  };
  if (teamId !== undefined && isSlackWorkspaceId(teamId)) {
    params["team_id"] = teamId;
  }
  const data = await slackPostForm("users.conversations", session, params, deps);
  return Array.isArray(data["channels"]) ? data["channels"] : [];
}

async function fetchUsersConversationsPage(args: {
  readonly session: SlackWorkspaceSession;
  readonly teamId?: string | undefined;
  readonly collection: ConversationCollection;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<void> {
  const channels = await fetchRawUsersConversations(args.session, args.teamId, args.deps);
  await appendParsedRows({
    session: args.session,
    rows: channels,
    collection: args.collection,
    workspaceTeamId: args.teamId,
    deps: args.deps,
  });
}

async function fetchBucketsForTeams(args: {
  readonly session: SlackWorkspaceSession;
  readonly teamIds: ReadonlyArray<string>;
  readonly state: EnterpriseFetchState;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<ReadonlyArray<ReadonlyArray<RawConversationEntry>>> {
  const buckets: Array<ReadonlyArray<RawConversationEntry>> = [];
  for (const teamId of args.teamIds) {
    try {
      const channels = await fetchRawUsersConversations(args.session, teamId, args.deps);
      args.state.anySucceeded = true;
      if (channels.length > 0) {
        buckets.push(channels.map((raw) => ({ raw, workspaceTeamId: teamId })));
      }
    } catch (err) {
      args.state.lastError = err;
      const detail = err instanceof Error ? err.message : "Slack workspace sync failed.";
      args.state.teamWarnings.push(`${teamId}: ${detail}`);
    }
  }
  return buckets;
}

function emitWarnings(
  warnings: ReadonlyArray<string>,
  onWarning?: (message: string) => void,
): void {
  if (onWarning === undefined) return;
  for (const warning of warnings) onWarning(warning);
}

/** Optional bounds and warning sink for Slack conversation discovery. */
export interface FetchSlackConversationsOptions {
  readonly maxResults?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

async function fetchBootAndDiscoveredTeams(args: {
  readonly session: SlackWorkspaceSession;
  readonly teamIds: Set<string>;
  readonly triedTeams: Set<string>;
  readonly collection: ConversationCollection;
  readonly state: EnterpriseFetchState;
  readonly maxResults?: number | undefined;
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
  const extraBuckets =
    newlyDiscovered.length > 0
      ? await fetchBucketsForTeams({
          session: args.session,
          teamIds: newlyDiscovered,
          state: args.state,
          deps: args.deps,
        })
      : [];
  const buckets = boot.rows.length > 0 ? [boot.rows, ...extraBuckets] : extraBuckets;
  await mergeAndParseRawBuckets({
    session: args.session,
    buckets,
    collection: args.collection,
    maxResults: args.maxResults,
    deps: args.deps,
  });
}

async function fetchEnterpriseConversations(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
  options?: FetchSlackConversationsOptions,
): Promise<ReadonlyArray<ParsedSlackConversation>> {
  const collection: ConversationCollection = { results: [], seen: new Set<string>() };
  const state: EnterpriseFetchState = {
    anySucceeded: false,
    lastError: undefined,
    teamWarnings: [],
  };
  const teamIds = new Set<string>(session.enterpriseTeamIds?.filter(isSlackWorkspaceId) ?? []);
  await discoverAuthTeamsList(session, teamIds, state, deps);
  const triedTeams = new Set<string>(teamIds);
  const initialBuckets = await fetchBucketsForTeams({
    session,
    teamIds: [...teamIds],
    state,
    deps,
  });
  await mergeAndParseRawBuckets({
    session,
    buckets: initialBuckets,
    collection,
    maxResults: options?.maxResults,
    deps,
  });
  if (collection.results.length === 0) {
    await fetchBootAndDiscoveredTeams({
      session,
      teamIds,
      triedTeams,
      collection,
      state,
      maxResults: options?.maxResults,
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
  emitWarnings(state.teamWarnings, options?.onWarning);
  return collection.results;
}

/**
 * Lists Slack channels and DMs accessible to one authenticated workspace or Enterprise Grid
 * session.
 */
export async function fetchSlackConversations(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
  options?: FetchSlackConversationsOptions,
): Promise<ReadonlyArray<ParsedSlackConversation>> {
  if (isEnterpriseOrgSession(session)) {
    return fetchEnterpriseConversations(session, deps, options);
  }
  const collection: ConversationCollection = { results: [], seen: new Set<string>() };
  const scopedTeamId =
    session.enterpriseId !== undefined && isSlackWorkspaceId(session.teamId)
      ? session.teamId
      : undefined;
  try {
    await fetchUsersConversationsPage({ session, teamId: scopedTeamId, collection, deps });
    if (collection.results.length > 0 || session.enterpriseId === undefined) {
      return collection.results;
    }
    return await fetchEnterpriseConversations(session, deps, options);
  } catch (err) {
    const isMissingArg = isSlackApiError(err) && err.code === "missing_argument";
    if (isMissingArg || session.enterpriseId !== undefined) {
      return fetchEnterpriseConversations(session, deps, options);
    }
    throw err;
  }
}
