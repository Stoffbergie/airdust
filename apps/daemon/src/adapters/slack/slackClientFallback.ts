import {
  collectBootWorkspaceIds,
  type ConversationCollection,
  mergeAndParseRawRows,
  type RawConversationEntry,
  seedBootUsers,
} from "./slackConversationParser.ts";
import {
  asRecord,
  asString,
  isSlackWorkspaceId,
  type SlackApiDeps,
  slackPostForm,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

const MAX_COUNTS_ENRICH = 30;

/** Shared status tracker across Enterprise Grid discovery and fallback strategies. */
export interface EnterpriseFetchState {
  anySucceeded: boolean;
  /** True when there may be more conversations than were read. */
  isCut: boolean;
  lastError: unknown;
  readonly teamWarnings: Array<string>;
}

/** Calls a Slack client bootstrap method, naming a workspace only when an org token needs it. */
export async function postBootOrCounts(
  method: "client.userBoot" | "client.counts",
  session: SlackWorkspaceSession,
  fallbackTeamId: string | undefined,
  deps?: SlackApiDeps,
): Promise<Record<string, unknown>> {
  const params = method === "client.counts" ? { thread_counts_by_channel: "true" } : {};
  try {
    return await slackPostForm(method, session, params, deps);
  } catch (err) {
    if (fallbackTeamId === undefined || !isSlackWorkspaceId(fallbackTeamId)) throw err;
    return slackPostForm(method, session, { ...params, team_id: fallbackTeamId }, deps);
  }
}

/** Fetches conversations and workspace IDs via Slack's `client.userBoot` bootstrap endpoint. */
export async function fetchViaUserBoot(args: {
  readonly session: SlackWorkspaceSession;
  readonly fallbackTeamId?: string | undefined;
  readonly discoveredTeams: Set<string>;
  readonly state: EnterpriseFetchState;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<{
  readonly rows: ReadonlyArray<RawConversationEntry>;
  readonly bootTeamId?: string | undefined;
}> {
  const entries: Array<RawConversationEntry> = [];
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
      for (const raw of rows) {
        entries.push({
          raw,
          forceIm: group.forceIm,
          forceMpim: group.forceMpim,
          workspaceTeamId: bootTeamId,
        });
      }
    }
    return { rows: entries, bootTeamId };
  } catch (err) {
    args.state.lastError = err;
    return { rows: [] };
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

/** Fetches conversations via Slack's `client.counts` endpoint and enriches nameless channels. */
export async function fetchViaClientCounts(args: {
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
      mergeAndParseRawRows({
        session: args.session,
        entries: [
          {
            raw: enriched,
            forceIm: entry.forceIm,
            forceMpim: entry.forceMpim,
            workspaceTeamId: args.fallbackTeamId,
          },
        ],
        collection: args.collection,
      });
    }
  } catch (err) {
    args.state.lastError = err;
  }
}
