// @effect-diagnostics globalDate:off
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  ensureTeamsSession,
  fetchTeamsConversations,
  fetchTeamsMessages,
  type TeamsApiDeps,
} from "./teamsApi.ts";
import {
  buildSenderVisual,
  type ParsedTeamsConversation,
  type ParsedTeamsMessage,
} from "./teamsParser.ts";
import {
  type DiscoveredTeamsAccount,
  discoverUnlockedTeamsAccounts,
  isTeamsSessionUnlocked,
} from "./tokenStore.ts";

const MAX_CONVERSATIONS_PER_TENANT = 25;

/** Outcome summary of a live Microsoft Teams sync pass. */
export interface TeamsSyncOutcome {
  readonly unlocked: boolean;
  readonly accountsSynced: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
}

function buildContainerId(tenantId: string, externalId: string): string {
  return `teams:${tenantId}:${externalId}`;
}

function buildMessageId(tenantId: string, convExternalId: string, externalId: string): string {
  return `teams-msg:${tenantId}:${convExternalId}:${externalId}`;
}

function upsertTeamsContainer(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  conv: ParsedTeamsConversation,
): string {
  const containerId = buildContainerId(account.tenantId, conv.externalId);
  store.db
    .prepare(
      `INSERT INTO containers(
         id, account_id, source, kind, external_id, workspace_name, name, topic,
         unread_count, member_count, is_included
       ) VALUES (?, ?, 'teams', ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET
         workspace_name = excluded.workspace_name,
         name = excluded.name,
         topic = excluded.topic,
         unread_count = excluded.unread_count,
         member_count = excluded.member_count`,
    )
    .run(
      containerId,
      account.accountId,
      conv.kind,
      conv.externalId,
      conv.workspaceName,
      conv.name,
      conv.topic,
      conv.unreadCount,
      conv.memberCount,
    );
  if (conv.kind === "dm") {
    const visual = buildSenderVisual(conv.peerName ?? conv.name);
    store.db
      .prepare(
        `INSERT INTO identity_endpoints(
           account_id, source, subject_id, kind, value_norm, display_name,
           initials, tint, presence, dm_id
         ) VALUES (?, 'teams', ?, 'mri', ?, ?, ?, ?, 'unknown', ?)
         ON CONFLICT(account_id, source, subject_id) DO UPDATE SET
           display_name = excluded.display_name,
           dm_id = excluded.dm_id`,
      )
      .run(
        account.accountId,
        conv.externalId,
        conv.peerEmail ?? conv.externalId,
        conv.peerName ?? conv.name,
        visual.initials,
        visual.tint,
        containerId,
      );
  }
  return containerId;
}

function upsertTeamsMessages(
  store: StoreDb,
  args: {
    readonly account: DiscoveredTeamsAccount;
    readonly containerId: string;
    readonly conv: ParsedTeamsConversation;
    readonly messages: ReadonlyArray<ParsedTeamsMessage>;
  },
): number {
  let count = 0;
  for (const msg of args.messages) {
    const itemId = buildMessageId(args.account.tenantId, args.conv.externalId, msg.externalId);
    const parentId =
      msg.parentExternalId !== undefined
        ? buildMessageId(args.account.tenantId, args.conv.externalId, msg.parentExternalId)
        : undefined;
    store.upsertItem({
      id: itemId,
      accountId: args.account.accountId,
      source: "teams",
      kind: parentId !== undefined ? "chat_reply" : "chat",
      threadId: parentId ?? args.containerId,
      containerId: args.containerId,
      parentItemId: parentId,
      externalId: msg.externalId,
      globalKey: itemId,
      senderSubjectId: msg.senderSubjectId,
      senderName: msg.senderName,
      senderEmail: msg.senderEmail,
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

async function syncSingleTeamsTenant(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  deps?: TeamsApiDeps,
): Promise<{ readonly channels: number; readonly messages: number }> {
  store.upsertAccount({
    id: account.accountId,
    source: "teams",
    displayName: account.displayName,
    label: "Teams",
    address: account.upn,
    isPersonal: false,
    freshness: "live",
    enabled: true,
    signatureText: "",
    metaJson: JSON.stringify({ tenantId: account.tenantId, oid: account.oid }),
  });
  if (!isAccountEnabled(store, account.accountId)) {
    return { channels: 0, messages: 0 };
  }
  const session = await ensureTeamsSession(account.tenantId, account.oid, deps);
  const conversations = (await fetchTeamsConversations(session, deps)).slice(
    0,
    MAX_CONVERSATIONS_PER_TENANT,
  );
  let messagesSynced = 0;
  for (const conv of conversations) {
    let messages: ReadonlyArray<ParsedTeamsMessage> = [];
    try {
      messages = await fetchTeamsMessages(session, conv.externalId, deps);
    } catch {
      messages = [];
    }
    store.transaction(() => {
      const containerId = upsertTeamsContainer(store, account, conv);
      messagesSynced += upsertTeamsMessages(store, { account, containerId, conv, messages });
    });
  }
  return { channels: conversations.length, messages: messagesSynced };
}

/**
 * Syncs unlocked Microsoft Teams tenant accounts, channels, DMs, and recent messages into
 * per-tenant isolated partitions. Never prompts Keychain when locked.
 */
export async function syncLiveTeamsAsync(
  store: StoreDb,
  deps?: TeamsApiDeps,
): Promise<TeamsSyncOutcome> {
  if (!isTeamsSessionUnlocked()) {
    return { unlocked: false, accountsSynced: 0, channelsSynced: 0, messagesSynced: 0 };
  }
  let discovered: ReadonlyArray<DiscoveredTeamsAccount>;
  try {
    discovered = discoverUnlockedTeamsAccounts(deps?.tokenStoreDeps);
  } catch {
    return { unlocked: true, accountsSynced: 0, channelsSynced: 0, messagesSynced: 0 };
  }
  if (discovered.length === 0) {
    return { unlocked: true, accountsSynced: 0, channelsSynced: 0, messagesSynced: 0 };
  }
  store.db.prepare(`DELETE FROM accounts WHERE id = 'teams:local:detected'`).run();
  let accountsSynced = 0;
  let channelsSynced = 0;
  let messagesSynced = 0;
  for (const account of discovered) {
    try {
      const res = await syncSingleTeamsTenant(store, account, deps);
      accountsSynced += 1;
      channelsSynced += res.channels;
      messagesSynced += res.messages;
    } catch {
      continue;
    }
  }
  if (accountsSynced > 0) {
    store.bumpRevision();
  }
  return { unlocked: true, accountsSynced, channelsSynced, messagesSynced };
}
