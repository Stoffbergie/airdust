import {
  asRecord,
  asString,
  cacheSlackChannelName,
  cacheSlackUserName,
  isSlackWorkspaceId,
  resolveSlackGroupName,
  resolveSlackUserName,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

/** Maximum conversations collected per workspace sync pass. */
export const MAX_CONVERSATIONS_FETCH = 60;

/** Parsed Slack channel or direct message container. */
export interface ParsedSlackConversation {
  readonly externalId: string;
  readonly kind: "channel" | "dm";
  readonly name: string;
  readonly topic: string;
  readonly memberCount: number;
  readonly dmUserId?: string | undefined;
  readonly workspaceTeamId?: string | undefined;
}

/** Unparsed Slack conversation row tagged with source metadata prior to user-name resolution. */
export interface RawConversationEntry {
  readonly raw: unknown;
  readonly forceIm?: boolean | undefined;
  readonly forceMpim?: boolean | undefined;
  readonly workspaceTeamId?: string | undefined;
}

/** Deduplicated conversation accumulator used across Enterprise Grid discovery strategies. */
export interface ConversationCollection {
  readonly results: Array<ParsedSlackConversation>;
  readonly seen: Set<string>;
}

function resolveRowWorkspaceTeamId(
  ch: Record<string, unknown>,
  fallbackTeamId?: string,
): string | undefined {
  if (fallbackTeamId !== undefined && isSlackWorkspaceId(fallbackTeamId)) return fallbackTeamId;
  const contextTeamId = asString(ch["context_team_id"]);
  if (isSlackWorkspaceId(contextTeamId)) return contextTeamId;
  const sharedTeams = ch["shared_team_ids"];
  if (!Array.isArray(sharedTeams)) return undefined;
  for (const item of sharedTeams) {
    const id = asString(item);
    if (isSlackWorkspaceId(id)) return id;
  }
  return undefined;
}

function readConversationTopic(ch: Record<string, unknown>): string {
  const topicValue = asString(asRecord(ch["topic"])["value"]);
  return topicValue.length > 0 ? topicValue : asString(asRecord(ch["purpose"])["value"]);
}

function readConversationMemberCount(ch: Record<string, unknown>, isIm: boolean): number {
  const raw = ch["num_members"];
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  return isIm ? 2 : 0;
}

async function resolveSlackConvName(args: {
  readonly session: SlackWorkspaceSession;
  readonly id: string;
  readonly rawName: string;
  readonly isIm: boolean;
  readonly isMpim: boolean;
  readonly dmUserId?: string | undefined;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<string> {
  if (args.isMpim) return resolveSlackGroupName({ ...args, channelId: args.id });
  if (!args.isIm) return args.rawName || args.id;
  if (args.dmUserId === undefined) return "Direct message";
  return resolveSlackUserName(args.session, args.dmUserId, args.deps, args.workspaceTeamId);
}

async function parseSlackConversationRow(args: {
  readonly session: SlackWorkspaceSession;
  readonly entry: RawConversationEntry;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<ParsedSlackConversation | undefined> {
  const ch = asRecord(args.entry.raw);
  const id = asString(ch["id"]);
  if (id.length === 0 || ch["is_archived"] === true) return undefined;
  const isIm = args.entry.forceIm === true || ch["is_im"] === true;
  const isMpim = args.entry.forceMpim === true || ch["is_mpim"] === true;
  const dmUserId = isIm ? asString(ch["user"]) || undefined : undefined;
  const workspaceTeamId = resolveRowWorkspaceTeamId(ch, args.entry.workspaceTeamId);
  const name = await resolveSlackConvName({
    session: args.session,
    id,
    rawName: asString(ch["name"]),
    isIm,
    isMpim,
    dmUserId,
    workspaceTeamId,
    deps: args.deps,
  });
  cacheSlackChannelName(args.session.teamId, id, name);
  return {
    externalId: id,
    kind: isIm || isMpim ? "dm" : "channel",
    name,
    topic: readConversationTopic(ch),
    memberCount: readConversationMemberCount(ch, isIm),
    dmUserId,
    workspaceTeamId,
  };
}

/** Parses and appends deduplicated non-archived conversations into a collection. */
export async function appendParsedRows(args: {
  readonly session: SlackWorkspaceSession;
  readonly rows: ReadonlyArray<unknown>;
  readonly collection: ConversationCollection;
  readonly forceIm?: boolean | undefined;
  readonly forceMpim?: boolean | undefined;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<void> {
  for (const raw of args.rows) {
    if (args.collection.results.length >= MAX_CONVERSATIONS_FETCH) return;
    const parsed = await parseSlackConversationRow({
      session: args.session,
      entry: {
        raw,
        forceIm: args.forceIm,
        forceMpim: args.forceMpim,
        workspaceTeamId: args.workspaceTeamId,
      },
      deps: args.deps,
    });
    if (parsed !== undefined && !args.collection.seen.has(parsed.externalId)) {
      args.collection.seen.add(parsed.externalId);
      args.collection.results.push(parsed);
    }
  }
}

function selectRawEntriesRoundRobin(
  buckets: ReadonlyArray<ReadonlyArray<RawConversationEntry>>,
  alreadySeen: ReadonlySet<string>,
  maxCount: number,
): ReadonlyArray<RawConversationEntry> {
  const selected: Array<RawConversationEntry> = [];
  const seenIds = new Set<string>(alreadySeen);
  const maxLen = buckets.reduce((max, b) => Math.max(max, b.length), 0);
  for (let idx = 0; idx < maxLen && selected.length < maxCount; idx += 1) {
    for (const bucket of buckets) {
      if (selected.length >= maxCount) break;
      const entry = bucket[idx];
      if (entry === undefined) continue;
      const ch = asRecord(entry.raw);
      const id = asString(ch["id"]);
      if (id.length === 0 || ch["is_archived"] === true || seenIds.has(id)) continue;
      seenIds.add(id);
      selected.push(entry);
    }
  }
  return selected;
}

/**
 * Round-robin merges raw per-workspace buckets, deduplicates by ID, caps to the sync limit, and
 * resolves DM display names only for the selected conversations.
 */
export async function mergeAndParseRawBuckets(args: {
  readonly session: SlackWorkspaceSession;
  readonly buckets: ReadonlyArray<ReadonlyArray<RawConversationEntry>>;
  readonly collection: ConversationCollection;
  readonly maxResults?: number | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<void> {
  const limit = args.maxResults ?? MAX_CONVERSATIONS_FETCH;
  const remaining = Math.max(0, limit - args.collection.results.length);
  const selected = selectRawEntriesRoundRobin(args.buckets, args.collection.seen, remaining);
  for (const entry of selected) {
    const parsed = await parseSlackConversationRow({
      session: args.session,
      entry,
      deps: args.deps,
    });
    if (parsed !== undefined && !args.collection.seen.has(parsed.externalId)) {
      args.collection.seen.add(parsed.externalId);
      args.collection.results.push(parsed);
    }
  }
}

/** Seeds the in-memory user display-name cache from a `client.userBoot` payload. */
export function seedBootUsers(session: SlackWorkspaceSession, rawUsers: unknown): void {
  if (!Array.isArray(rawUsers)) return;
  for (const raw of rawUsers) {
    const user = asRecord(raw);
    const id = asString(user["id"]);
    if (id.length === 0) continue;
    const profile = asRecord(user["profile"]);
    const name =
      asString(profile["display_name"]) ||
      asString(profile["real_name"]) ||
      asString(user["real_name"]) ||
      asString(user["name"]);
    cacheSlackUserName(session.teamId, id, name);
  }
}

function collectTeamIdsFromArray(rawList: unknown, out: Set<string>): void {
  if (!Array.isArray(rawList)) return;
  for (const raw of rawList) {
    const id = asString(asRecord(raw)["id"]);
    if (isSlackWorkspaceId(id)) out.add(id);
  }
}

/** Collects constituent `T...` workspace IDs from a `client.userBoot` response payload. */
export function collectBootWorkspaceIds(data: Record<string, unknown>, out: Set<string>): void {
  const teamId = asString(asRecord(data["team"])["id"]);
  if (isSlackWorkspaceId(teamId)) out.add(teamId);
  collectTeamIdsFromArray(data["workspaces"], out);
  collectTeamIdsFromArray(asRecord(data["enterprise"])["teams"], out);
}
