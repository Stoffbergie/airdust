import {
  asRecord,
  asString,
  cacheSlackChannelName,
  cacheSlackUserName,
  isSlackWorkspaceId,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

/** Parsed Slack channel or direct message container. */
export interface ParsedSlackConversation {
  readonly externalId: string;
  readonly kind: "channel" | "dm";
  /** Slack's own name, which for a direct message is empty or a list of handles. */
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
  const count = typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
  return isIm && count === 0 ? 2 : count;
}

function parseSlackConversationRow(
  session: SlackWorkspaceSession,
  entry: RawConversationEntry,
): ParsedSlackConversation | undefined {
  const ch = asRecord(entry.raw);
  const id = asString(ch["id"]);
  if (id.length === 0 || ch["is_archived"] === true) return undefined;
  const isIm = entry.forceIm === true || ch["is_im"] === true;
  const isMpim = entry.forceMpim === true || ch["is_mpim"] === true;
  const dmUserId = isIm ? asString(ch["user"]) || undefined : undefined;
  const workspaceTeamId = resolveRowWorkspaceTeamId(ch, entry.workspaceTeamId);
  const kind = isIm || isMpim ? "dm" : "channel";
  const name = asString(ch["name"]) || (kind === "dm" ? "" : id);
  if (kind === "channel") cacheSlackChannelName(session.teamId, id, name);
  return {
    externalId: id,
    kind,
    name,
    topic: readConversationTopic(ch),
    memberCount: readConversationMemberCount(ch, isIm),
    dmUserId,
    workspaceTeamId,
  };
}

/** Adds the conversations not collected yet, leaving out archived ones. */
export function mergeAndParseRawRows(args: {
  readonly session: SlackWorkspaceSession;
  readonly entries: ReadonlyArray<RawConversationEntry>;
  readonly collection: ConversationCollection;
}): void {
  const { session, collection } = args;
  for (const entry of args.entries) {
    const parsed = parseSlackConversationRow(session, entry);
    if (parsed === undefined || collection.seen.has(parsed.externalId)) continue;
    collection.seen.add(parsed.externalId);
    collection.results.push(parsed);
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
