import {
  appendParsedRows,
  collectBootWorkspaceIds,
  type ConversationCollection,
  MAX_CONVERSATIONS_FETCH,
  type ParsedSlackConversation,
  seedBootUsers,
} from "./slackConversationParser.ts";
import {
  asRecord,
  asString,
  isEnterpriseOrgSession,
  isSlackApiError,
  isSlackWorkspaceId,
  type SlackApiDeps,
  slackPostForm,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

export { type ParsedSlackConversation };

const MAX_AUTH_TEAMS_PAGES = 5;
const MAX_COUNTS_ENRICH = 30;
const CONVERSATION_TYPES = "public_channel,private_channel,im,mpim";

interface EnterpriseFetchState {
  anySucceeded: boolean;
  lastError: unknown;
}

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

async function fetchUsersConversationsPage(args: {
  readonly session: SlackWorkspaceSession;
  readonly teamId?: string | undefined;
  readonly collection: ConversationCollection;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<void> {
  const params: Record<string, string> = {
    types: CONVERSATION_TYPES,
    exclude_archived: "true",
    limit: String(MAX_CONVERSATIONS_FETCH),
  };
  if (args.teamId !== undefined && isSlackWorkspaceId(args.teamId)) {
    params["team_id"] = args.teamId;
  }
  const data = await slackPostForm("users.conversations", args.session, params, args.deps);
  const channels = Array.isArray(data["channels"]) ? data["channels"] : [];
  await appendParsedRows({
    session: args.session,
    rows: channels,
    collection: args.collection,
    workspaceTeamId: args.teamId,
    deps: args.deps,
  });
}

async function fetchForDiscoveredTeams(args: {
  readonly session: SlackWorkspaceSession;
  readonly teamIds: ReadonlyArray<string>;
  readonly collection: ConversationCollection;
  readonly state: EnterpriseFetchState;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<void> {
  for (const teamId of args.teamIds) {
    if (args.collection.results.length >= MAX_CONVERSATIONS_FETCH) return;
    try {
      await fetchUsersConversationsPage({
        session: args.session,
        teamId,
        collection: args.collection,
        deps: args.deps,
      });
      args.state.anySucceeded = true;
    } catch (err) {
      args.state.lastError = err;
    }
  }
}

async function postBootOrCounts(
  method: "client.userBoot" | "client.counts",
  session: SlackWorkspaceSession,
  fallbackTeamId: string | undefined,
  deps?: SlackApiDeps,
): Promise<Record<string, unknown>> {
  try {
    return await slackPostForm(method, session, {}, deps);
  } catch (err) {
    if (fallbackTeamId === undefined || !isSlackWorkspaceId(fallbackTeamId)) throw err;
    return slackPostForm(method, session, { team_id: fallbackTeamId }, deps);
  }
}

async function fetchViaUserBoot(args: {
  readonly session: SlackWorkspaceSession;
  readonly fallbackTeamId?: string | undefined;
  readonly collection: ConversationCollection;
  readonly discoveredTeams: Set<string>;
  readonly state: EnterpriseFetchState;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<void> {
  try {
    const data = await postBootOrCounts(
      "client.userBoot",
      args.session,
      args.fallbackTeamId,
      args.deps,
    );
    args.state.anySucceeded = true;
    seedBootUsers(args.session, data["users"]);
    collectBootWorkspaceIds(data, args.discoveredTeams);
    const bootTeamId = asString(asRecord(data["team"])["id"]) || args.fallbackTeamId;
    const groups: ReadonlyArray<{
      readonly key: "channels" | "ims" | "mpims";
      readonly forceIm?: boolean;
      readonly forceMpim?: boolean;
    }> = [{ key: "channels" }, { key: "ims", forceIm: true }, { key: "mpims", forceMpim: true }];
    for (const group of groups) {
      const rawGroup = data[group.key];
      const rows: ReadonlyArray<unknown> = Array.isArray(rawGroup) ? rawGroup : [];
      await appendParsedRows({
        session: args.session,
        rows,
        collection: args.collection,
        forceIm: group.forceIm,
        forceMpim: group.forceMpim,
        workspaceTeamId: bootTeamId,
        deps: args.deps,
      });
    }
  } catch (err) {
    args.state.lastError = err;
  }
}

async function enrichCountRow(args: {
  readonly session: SlackWorkspaceSession;
  readonly raw: unknown;
  readonly isIm: boolean;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<unknown> {
  const row = asRecord(args.raw);
  const id = asString(row["id"]);
  if (id.length === 0) return args.raw;
  if (asString(row["name"]).length > 0 || (args.isIm && asString(row["user"]).length > 0)) {
    return args.raw;
  }
  try {
    const info = await slackPostForWorkspace({
      method: "conversations.info",
      session: args.session,
      params: { channel: id },
      workspaceTeamId: args.workspaceTeamId,
      deps: args.deps,
    });
    const ch = asRecord(info["channel"]);
    return asString(ch["id"]).length > 0 ? ch : args.raw;
  } catch {
    return args.raw;
  }
}

async function fetchViaClientCounts(args: {
  readonly session: SlackWorkspaceSession;
  readonly fallbackTeamId?: string | undefined;
  readonly collection: ConversationCollection;
  readonly state: EnterpriseFetchState;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<void> {
  try {
    const data = await postBootOrCounts(
      "client.counts",
      args.session,
      args.fallbackTeamId,
      args.deps,
    );
    args.state.anySucceeded = true;
    const entries: Array<{
      readonly raw: unknown;
      readonly forceIm?: boolean;
      readonly forceMpim?: boolean;
    }> = [];
    for (const raw of Array.isArray(data["channels"]) ? data["channels"] : []) {
      entries.push({ raw });
    }
    for (const raw of Array.isArray(data["ims"]) ? data["ims"] : []) {
      entries.push({ raw, forceIm: true });
    }
    for (const raw of Array.isArray(data["mpims"]) ? data["mpims"] : []) {
      entries.push({ raw, forceMpim: true });
    }
    for (const entry of entries.slice(0, MAX_COUNTS_ENRICH)) {
      const enriched = await enrichCountRow({
        session: args.session,
        raw: entry.raw,
        isIm: entry.forceIm === true,
        workspaceTeamId: args.fallbackTeamId,
        deps: args.deps,
      });
      await appendParsedRows({
        session: args.session,
        rows: [enriched],
        collection: args.collection,
        forceIm: entry.forceIm,
        forceMpim: entry.forceMpim,
        workspaceTeamId: args.fallbackTeamId,
        deps: args.deps,
      });
    }
  } catch (err) {
    args.state.lastError = err;
  }
}

async function fetchEnterpriseConversations(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<ParsedSlackConversation>> {
  const collection: ConversationCollection = { results: [], seen: new Set<string>() };
  const state: EnterpriseFetchState = { anySucceeded: false, lastError: undefined };
  const teamIds = new Set<string>(session.enterpriseTeamIds?.filter(isSlackWorkspaceId) ?? []);
  await discoverAuthTeamsList(session, teamIds, state, deps);
  const triedTeams = new Set<string>(teamIds);
  await fetchForDiscoveredTeams({ session, teamIds: [...teamIds], collection, state, deps });
  if (collection.results.length > 0) return collection.results;
  await fetchViaUserBoot({
    session,
    fallbackTeamId: [...teamIds][0],
    collection,
    discoveredTeams: teamIds,
    state,
    deps,
  });
  if (collection.results.length > 0) return collection.results;
  const newlyDiscovered = [...teamIds].filter((id) => !triedTeams.has(id));
  if (newlyDiscovered.length > 0) {
    await fetchForDiscoveredTeams({ session, teamIds: newlyDiscovered, collection, state, deps });
    if (collection.results.length > 0) return collection.results;
  }
  await fetchViaClientCounts({
    session,
    fallbackTeamId: [...teamIds][0],
    collection,
    state,
    deps,
  });
  if (collection.results.length > 0) return collection.results;
  if (!state.anySucceeded && state.lastError !== undefined) throw state.lastError;
  return collection.results;
}

/**
 * Lists Slack channels and DMs accessible to one authenticated workspace or Enterprise Grid
 * session.
 */
export async function fetchSlackConversations(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<ParsedSlackConversation>> {
  if (isEnterpriseOrgSession(session)) {
    return fetchEnterpriseConversations(session, deps);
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
    return await fetchEnterpriseConversations(session, deps);
  } catch (err) {
    const isMissingArg = isSlackApiError(err) && err.code === "missing_argument";
    if (isMissingArg || session.enterpriseId !== undefined) {
      return fetchEnterpriseConversations(session, deps);
    }
    throw err;
  }
}
