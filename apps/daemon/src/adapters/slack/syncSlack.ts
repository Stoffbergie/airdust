import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { upsertChatContainer } from "../chatContainerStore.ts";
import {
  type ChatInboxCandidate,
  projectChatConversationToInbox,
  refreshContainerReplyCounts,
} from "../chatInboxProjection.ts";
import {
  fetchSlackConversations,
  fetchSlackHistory,
  fetchSlackThreadReplies,
  type ParsedSlackConversation,
  type ParsedSlackMessage,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "./slackApi.ts";
import { isSlackSessionUnlocked, listUnlockedSlackSessions } from "./slackSessionReader.ts";

const MAX_CHANNELS_PER_WORKSPACE = 25;
const MAX_THREADS_PER_CHANNEL = 5;

/** Outcome summary of a live Slack Desktop sync pass. */
export interface SlackSyncOutcome {
  readonly unlocked: boolean;
  readonly workspacesSynced: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
  readonly errors?: ReadonlyArray<string> | undefined;
}

function buildMessageId(accountId: string, channelExternalId: string, ts: string): string {
  return `slack-msg:${accountId}:${channelExternalId}:${ts}`;
}

function upsertSlackContainer(
  store: StoreDb,
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
): string {
  const identityValue = conv.dmUserId ?? conv.externalId;
  return upsertChatContainer(store, {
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
  });
}

function upsertOneSlackMessage(
  store: StoreDb,
  args: {
    readonly session: SlackWorkspaceSession;
    readonly containerId: string;
    readonly conv: ParsedSlackConversation;
    readonly msg: ParsedSlackMessage;
  },
): ChatInboxCandidate {
  const { msg } = args;
  const itemId = buildMessageId(args.session.accountId, args.conv.externalId, msg.externalId);
  const parentId =
    msg.parentExternalId !== undefined
      ? buildMessageId(args.session.accountId, args.conv.externalId, msg.parentExternalId)
      : undefined;
  const threadId = parentId ?? args.containerId;
  store.upsertItem({
    id: itemId,
    accountId: args.session.accountId,
    source: "slack",
    kind: parentId !== undefined ? "chat_reply" : "chat",
    threadId,
    containerId: args.containerId,
    parentItemId: parentId,
    externalId: msg.externalId,
    globalKey: itemId,
    senderSubjectId: msg.senderSubjectId,
    senderName: msg.senderName,
    senderEmail: "",
    senderInitials: msg.senderInitials,
    senderTint: msg.senderTint,
    createdAt: msg.createdAtMs,
    subject: args.conv.name,
    snippet: msg.bodyText,
    bodyText: msg.bodyText,
    flagsMask: msg.isMention ? 16 : 0,
    replyCount: msg.replyCount,
    bodyState: 1,
    richIr: { text: msg.bodyText },
  });
  return {
    itemId,
    threadId,
    senderName: msg.senderName,
    senderInitials: msg.senderInitials,
    senderTint: msg.senderTint,
    createdAtMs: msg.createdAtMs,
    bodyText: msg.bodyText,
    isMention: msg.isMention,
    isSelf: msg.senderSubjectId === args.session.userId,
  };
}

function upsertSlackMessages(
  store: StoreDb,
  args: {
    readonly session: SlackWorkspaceSession;
    readonly containerId: string;
    readonly conv: ParsedSlackConversation;
    readonly messages: ReadonlyArray<ParsedSlackMessage>;
  },
): number {
  const inboxCandidates = args.messages.map((msg) =>
    upsertOneSlackMessage(store, {
      session: args.session,
      containerId: args.containerId,
      conv: args.conv,
      msg,
    }),
  );
  refreshContainerReplyCounts(store, args.containerId);
  projectChatConversationToInbox(store, {
    source: "slack",
    accountId: args.session.accountId,
    accountLabel: args.session.teamName,
    containerId: args.containerId,
    containerKind: args.conv.kind,
    containerName: args.conv.name,
    candidates: inboxCandidates,
  });
  return inboxCandidates.length;
}

function isAccountEnabled(store: StoreDb, accountId: string): boolean {
  const row = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT enabled FROM accounts WHERE id = ?`,
    accountId,
  );
  return row === undefined || row.enabled === 1;
}

async function fetchConversationMessages(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<ParsedSlackMessage>> {
  try {
    const history = await fetchSlackHistory(session, conv.externalId, deps, conv.workspaceTeamId);
    const messages: Array<ParsedSlackMessage> = [...history];
    const threadedRoots = history
      .filter((m) => m.replyCount > 0 && m.parentExternalId === undefined)
      .slice(0, MAX_THREADS_PER_CHANNEL);
    for (const root of threadedRoots) {
      try {
        const replies = await fetchSlackThreadReplies(
          {
            session,
            channelId: conv.externalId,
            threadTs: root.externalId,
            workspaceTeamId: conv.workspaceTeamId,
          },
          deps,
        );
        messages.push(...replies);
      } catch {
        continue;
      }
    }
    return messages;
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
    const messages = await fetchConversationMessages(session, conv, deps);
    store.transaction(() => {
      const containerId = upsertSlackContainer(store, session, conv);
      messagesSynced += upsertSlackMessages(store, { session, containerId, conv, messages });
    });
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
