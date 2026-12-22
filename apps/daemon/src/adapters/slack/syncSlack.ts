// @effect-diagnostics globalDate:off
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { SyncedChatContainer } from "../chatContainerStore.ts";
import { storeChatConversation } from "../chatConversationSync.ts";
import type { ParsedChatMessage } from "../chatMessage.ts";
import { type ChatMessageTarget, findMissingChatMessages } from "../chatMessageStore.ts";
import {
  fetchSlackConversations,
  fetchSlackHistory,
  fetchSlackThreadReplies,
  type ParsedSlackConversation,
  type SlackApiDeps,
  type SlackMessagePage,
  type SlackWorkspaceSession,
} from "./slackApi.ts";
import { isSlackSessionUnlocked, listUnlockedSlackSessions } from "./slackSessionReader.ts";

const MAX_CHANNELS_PER_WORKSPACE = 25;
const MAX_THREADS_PER_CHANNEL = 5;
const JUST_SENT_MARGIN_MS = 10_000;

/** Outcome summary of a live Slack Desktop sync pass. */
export interface SlackSyncOutcome {
  readonly unlocked: boolean;
  readonly workspacesSynced: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
  readonly errors?: ReadonlyArray<string> | undefined;
}

interface FetchedSlackPage extends SlackMessagePage {
  readonly parentExternalId?: string | undefined;
}

function toChatContainer(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
): SyncedChatContainer {
  const identityValue = conv.dmUserId ?? conv.externalId;
  return {
    accountId: session.accountId,
    source: "slack",
    kind: conv.kind,
    externalId: conv.externalId,
    workspaceName: session.teamName,
    name: conv.name,
    topic: conv.topic,
    unreadCount: 0,
    memberCount: conv.memberCount,
    metaJson: JSON.stringify(
      conv.workspaceTeamId !== undefined ? { workspaceTeamId: conv.workspaceTeamId } : {},
    ),
    identity: { subjectId: identityValue, kind: "slack_user", value: identityValue },
  };
}

function findDeletedMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  pages: ReadonlyArray<FetchedSlackPage>,
  fetchStartedMs: number,
): ReadonlyArray<string> {
  return pages.flatMap((page) =>
    findMissingChatMessages(store, target, {
      parentExternalId: page.parentExternalId,
      fromMs: page.completeFromMs,
      beforeMs: fetchStartedMs - JUST_SENT_MARGIN_MS,
      externalIds: new Set(page.messages.map((message) => message.externalId)),
    }),
  );
}

function isAccountEnabled(store: StoreDb, accountId: string): boolean {
  const row = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT enabled FROM accounts WHERE id = ?`,
    accountId,
  );
  return row === undefined || row.enabled === 1;
}

/** Says a message has no replies, so ones stored before the last was deleted are removed. */
function toEmptyThreadPage(root: ParsedChatMessage): FetchedSlackPage {
  return { messages: [], completeFromMs: 0, parentExternalId: root.externalId };
}

async function fetchThreadPages(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
  roots: ReadonlyArray<ParsedChatMessage>,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<FetchedSlackPage>> {
  const pages: Array<FetchedSlackPage> = [];
  for (const root of roots.slice(0, MAX_THREADS_PER_CHANNEL)) {
    try {
      const args = {
        session,
        channelId: conv.externalId,
        threadTs: root.externalId,
        workspaceTeamId: conv.workspaceTeamId,
      };
      const page = await fetchSlackThreadReplies(args, deps);
      pages.push({ ...page, parentExternalId: root.externalId });
    } catch {
      continue;
    }
  }
  return pages;
}

async function fetchConversationPages(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<FetchedSlackPage>> {
  try {
    const history = await fetchSlackHistory(session, conv.externalId, deps, conv.workspaceTeamId);
    const roots = history.messages.filter((message) => message.parentExternalId === undefined);
    const withoutReplies = roots.filter((root) => root.replyCount === 0).map(toEmptyThreadPage);
    const threads = roots.filter((root) => root.replyCount > 0);
    return [history, ...withoutReplies, ...(await fetchThreadPages(session, conv, threads, deps))];
  } catch {
    return [];
  }
}

async function syncSingleSlackWorkspace(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<{
  readonly channels: number;
  readonly messages: number;
  readonly warnings: ReadonlyArray<string>;
}> {
  store.upsertAccount({
    id: session.accountId,
    source: "slack",
    displayName: `${session.teamName} (${session.userName})`,
    label: session.teamName,
    address: session.userName,
    isPersonal: false,
    freshness: "live",
    enabled: true,
    signatureText: "",
    metaJson: JSON.stringify({
      teamId: session.teamId,
      userId: session.userId,
      ...(session.enterpriseId !== undefined ? { enterpriseId: session.enterpriseId } : {}),
    }),
  });
  if (!isAccountEnabled(store, session.accountId)) {
    return { channels: 0, messages: 0, warnings: [] };
  }
  const warnings: Array<string> = [];
  const conversations = (
    await fetchSlackConversations(session, deps, {
      maxResults: MAX_CHANNELS_PER_WORKSPACE,
      onWarning: (warning) => warnings.push(warning),
    })
  ).slice(0, MAX_CHANNELS_PER_WORKSPACE);
  let messagesSynced = 0;
  for (const conv of conversations) {
    const fetchStartedMs = Date.now();
    const pages = await fetchConversationPages(session, conv, deps);
    const messages = pages.flatMap((page) => page.messages);
    storeChatConversation(store, toChatContainer(session, conv), {
      accountLabel: session.teamName,
      messages,
      findDeleted: (target) => findDeletedMessages(store, target, pages, fetchStartedMs),
      isSelf: (senderSubjectId) => senderSubjectId === session.userId,
    });
    messagesSynced += messages.length;
  }
  return { channels: conversations.length, messages: messagesSynced, warnings };
}

/**
 * Syncs unlocked Slack Desktop workspaces, channels, DMs, and recent messages into isolated
 * per-workspace partitions. Never prompts Keychain when locked.
 */
export async function syncLiveSlackAsync(
  store: StoreDb,
  deps?: SlackApiDeps,
): Promise<SlackSyncOutcome> {
  if (!isSlackSessionUnlocked()) {
    return { unlocked: false, workspacesSynced: 0, channelsSynced: 0, messagesSynced: 0 };
  }
  const sessions = listUnlockedSlackSessions();
  if (sessions.length === 0) {
    return { unlocked: true, workspacesSynced: 0, channelsSynced: 0, messagesSynced: 0 };
  }
  store.db
    .prepare(`DELETE FROM accounts WHERE id IN ('slack:dmg:detected', 'slack:app-store:detected')`)
    .run();
  let workspacesSynced = 0;
  let channelsSynced = 0;
  let messagesSynced = 0;
  const errors: Array<string> = [];
  for (const session of sessions) {
    try {
      const res = await syncSingleSlackWorkspace(store, session, deps);
      workspacesSynced += 1;
      channelsSynced += res.channels;
      messagesSynced += res.messages;
      for (const warning of res.warnings) {
        errors.push(`${session.teamName}: ${warning}`);
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Slack sync failed.";
      errors.push(`${session.teamName}: ${detail}`);
    }
  }
  if (workspacesSynced > 0 || errors.length > 0) {
    store.bumpRevision();
  }
  return {
    unlocked: true,
    workspacesSynced,
    channelsSynced,
    messagesSynced,
    ...(errors.length > 0 ? { errors } : {}),
  };
}
