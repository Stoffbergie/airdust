import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { buildSenderVisual } from "../teams/teamsParser.ts";
import {
  fetchSlackConversations,
  fetchSlackHistory,
  type ParsedSlackConversation,
  type ParsedSlackMessage,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "./slackApi.ts";
import { isSlackSessionUnlocked, listUnlockedSlackSessions } from "./slackSessionReader.ts";

const MAX_CHANNELS_PER_WORKSPACE = 25;

/** Outcome summary of a live Slack Desktop sync pass. */
export interface SlackSyncOutcome {
  readonly unlocked: boolean;
  readonly workspacesSynced: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
}

function buildContainerId(teamId: string, externalId: string): string {
  return `slack:${teamId}:${externalId}`;
}

function buildMessageId(teamId: string, channelExternalId: string, ts: string): string {
  return `slack-msg:${teamId}:${channelExternalId}:${ts}`;
}

function upsertSlackContainer(
  store: StoreDb,
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
): string {
  const containerId = buildContainerId(session.teamId, conv.externalId);
  store.db
    .prepare(
      `INSERT INTO containers(
         id, account_id, source, kind, external_id, workspace_name, name, topic,
         unread_count, member_count, is_included
       ) VALUES (?, ?, 'slack', ?, ?, ?, ?, ?, 0, ?, 1)
       ON CONFLICT(id) DO UPDATE SET
         workspace_name = excluded.workspace_name,
         name = excluded.name,
         topic = excluded.topic,
         member_count = excluded.member_count`,
    )
    .run(
      containerId,
      session.accountId,
      conv.kind,
      conv.externalId,
      session.teamName,
      conv.name,
      conv.topic,
      conv.memberCount,
    );
  if (conv.kind === "dm") {
    const visual = buildSenderVisual(conv.name);
    store.db
      .prepare(
        `INSERT INTO identity_endpoints(
           account_id, source, subject_id, kind, value_norm, display_name,
           initials, tint, presence, dm_id
         ) VALUES (?, 'slack', ?, 'slack_user', ?, ?, ?, ?, 'unknown', ?)
         ON CONFLICT(account_id, source, subject_id) DO UPDATE SET
           display_name = excluded.display_name,
           dm_id = excluded.dm_id`,
      )
      .run(
        session.accountId,
        conv.dmUserId ?? conv.externalId,
        conv.dmUserId ?? conv.externalId,
        conv.name,
        visual.initials,
        visual.tint,
        containerId,
      );
  }
  return containerId;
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
  let count = 0;
  for (const msg of args.messages) {
    const itemId = buildMessageId(args.session.teamId, args.conv.externalId, msg.externalId);
    const parentId =
      msg.parentExternalId !== undefined
        ? buildMessageId(args.session.teamId, args.conv.externalId, msg.parentExternalId)
        : undefined;
    store.upsertItem({
      id: itemId,
      accountId: args.session.accountId,
      source: "slack",
      kind: parentId !== undefined ? "chat_reply" : "chat",
      threadId: parentId ?? args.containerId,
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
      snippet: msg.bodyText.slice(0, 200),
      bodyText: msg.bodyText,
      flagsMask: msg.isMention ? 16 : 0,
      bodyState: 1,
      richIr: { text: msg.bodyText },
    });
    count += 1;
  }
  return count;
}

function isAccountEnabled(store: StoreDb, accountId: string): boolean {
  const row = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT enabled FROM accounts WHERE id = ?`,
    accountId,
  );
  return row === undefined || row.enabled === 1;
}

async function syncSingleSlackWorkspace(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<{ readonly channels: number; readonly messages: number }> {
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
    metaJson: JSON.stringify({ teamId: session.teamId, userId: session.userId }),
  });
  if (!isAccountEnabled(store, session.accountId)) {
    return { channels: 0, messages: 0 };
  }
  const conversations = (await fetchSlackConversations(session, deps)).slice(
    0,
    MAX_CHANNELS_PER_WORKSPACE,
  );
  let messagesSynced = 0;
  for (const conv of conversations) {
    let messages: ReadonlyArray<ParsedSlackMessage> = [];
    try {
      messages = await fetchSlackHistory(session, conv.externalId, deps);
    } catch {
      messages = [];
    }
    store.transaction(() => {
      const containerId = upsertSlackContainer(store, session, conv);
      messagesSynced += upsertSlackMessages(store, { session, containerId, conv, messages });
    });
  }
  return { channels: conversations.length, messages: messagesSynced };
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
  for (const session of sessions) {
    try {
      const res = await syncSingleSlackWorkspace(store, session, deps);
      workspacesSynced += 1;
      channelsSynced += res.channels;
      messagesSynced += res.messages;
    } catch {
      continue;
    }
  }
  if (workspacesSynced > 0) {
    store.bumpRevision();
  }
  return { unlocked: true, workspacesSynced, channelsSynced, messagesSynced };
}
