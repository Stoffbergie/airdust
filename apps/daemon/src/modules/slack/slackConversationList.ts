import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { buildChatContainerId, readStoredChatName } from "../chat/store/list/chatContainerStore.ts";
import type { ChatListing, ListedChatConversation } from "../chat/sync/chatDriver.ts";
import { fillMissingSlackNames } from "./people/slackMissingNames.ts";
import {
  fetchSlackActivity,
  isOtherLayerActivity,
  type SlackActivityMap,
  type SlackConversationActivity,
} from "./slackActivity.ts";
import {
  isEnterpriseOrgSession,
  type ParsedSlackConversation,
  readProtectedSlackExternalIds,
  readSlackDirectory,
  type SlackApiDeps,
  type SlackDirectory,
  type SlackWorkspaceSession,
} from "./slackApi.ts";
import { noteUnreadReplies } from "./slackDeepReads.ts";
import { describeUnnamedSlackDm, nameSlackDirectMessages } from "./slackDirectMessageNames.ts";

function resolveSlackMuted(
  known: SlackConversationActivity | undefined,
  mutedSet: ReadonlySet<string> | undefined,
  externalId: string,
): boolean | undefined {
  if (known?.isMuted === true || mutedSet?.has(externalId) === true) return true;
  if (known?.isMuted === false || mutedSet !== undefined) return false;
  return undefined;
}

/** Changes with every message, also with one in a thread they follow. */
function toActivityKey({ latestTs, unreadReplies }: SlackConversationActivity): string {
  return unreadReplies > 0 ? `${latestTs}+${String(unreadReplies)}` : latestTs;
}

function listConversation(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
  {
    names,
    mutedByTeam,
    activity,
    workspaceName,
  }: Pick<SlackDirectory, "names" | "mutedByTeam"> & {
    readonly activity?: SlackActivityMap | undefined;
    readonly workspaceName: string;
  },
): ListedChatConversation {
  const identityValue = conv.dmUserId ?? conv.externalId;
  const known = activity?.get(conv.externalId);
  const containerId = buildChatContainerId(session.accountId, conv.externalId);
  if (known !== undefined) noteUnreadReplies(containerId, known.unreadReplies);
  const mutedSet = mutedByTeam.get(conv.workspaceTeamId ?? session.teamId);
  const isFromOtherLayer = isOtherLayerActivity(session, activity);
  const mayBeLeftOut =
    activity === undefined || isEnterpriseOrgSession(session) || isFromOtherLayer;
  const read = isFromOtherLayer ? undefined : known;
  const quietKey = mayBeLeftOut ? undefined : "0";
  return {
    container: {
      accountId: session.accountId,
      source: "slack",
      kind: conv.kind,
      externalId: conv.externalId,
      workspaceName,
      name: names.get(conv.externalId) ?? conv.name,
      topic: conv.topic,
      memberCount: conv.memberCount,
      identity: { subjectId: identityValue, kind: "slack_user", value: identityValue },
    },
    workspaceTeamId: conv.workspaceTeamId,
    activityKey: known === undefined ? quietKey : toActivityKey(known),
    latestMs: known?.latestMs ?? 0,
    readUpToMs: read?.readUpToMs,
    readMarkMs: read?.readMarkMs,
    mayHaveUnreadMention: read?.mayHaveUnreadMention,
    isMuted: resolveSlackMuted(read, mutedSet, conv.externalId),
  };
}

/** Also changes with a new list of channels, and as long as names are still being looked up. */
function toNewsKey(
  { fetchedAtMs, names }: SlackDirectory,
  activity: SlackActivityMap | undefined,
): string | undefined {
  return activity && JSON.stringify([fetchedAtMs, names.size, ...activity]);
}

/** Reads what the workspace is called in Airdust, which can differ from its name in Slack. */
function readWorkspaceName(store: StoreDb, session: SlackWorkspaceSession): string {
  const account = sqlGet<{ readonly label: string }>(
    store.db,
    `SELECT label FROM accounts WHERE id = ?`,
    session.accountId,
  );
  return account?.label || session.teamName;
}

/** Lists the conversations of a workspace with what is known of each, without its messages. */
export async function listSlackConversations(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ChatListing> {
  const activity = await fetchSlackActivity(session, deps);
  const directory = await readSlackDirectory(session, activity, deps);
  const { conversations, names, mutedByTeam } = directory;
  const nameOf = (conv: ParsedSlackConversation) =>
    names.get(conv.externalId) ??
    readStoredChatName(store, buildChatContainerId(session.accountId, conv.externalId)) ??
    describeUnnamedSlackDm(session, conv);
  const workspaceName = readWorkspaceName(store, session);
  const isCut = directory.isCut || conversations.length === 0;
  return {
    conversations: conversations.map((conv) => ({
      ...listConversation(session, conv, { names, mutedByTeam, activity, workspaceName }),
      nameFrom: conv.kind === "dm" ? () => nameOf(conv) : undefined,
    })),
    isComplete: !isCut && directory.warnings.length === 0,
    isCut,
    isPartRefused: directory.warnings.length > 0,
    mayLackNews: isOtherLayerActivity(session, activity),
    protectedExternalIds: readProtectedSlackExternalIds(
      session,
      conversations,
      directory.fetchedAtMs,
    ),
    correctMessages: () => fillMissingSlackNames(store, session, deps),
    newsKey: isCut ? undefined : toNewsKey(directory, activity),
    findNames: () =>
      nameSlackDirectMessages(
        session,
        conversations.filter((conv) => conv.kind === "dm"),
        names,
        deps,
      ),
  };
}
