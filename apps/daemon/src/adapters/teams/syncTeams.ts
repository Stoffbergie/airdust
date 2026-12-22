// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { buildChatContainerId, type SyncedChatContainer } from "../chatContainerStore.ts";
import { storeChatConversation } from "../chatConversationSync.ts";
import type { ParsedChatMessage } from "../chatMessage.ts";
import {
  ensureTeamsSession,
  fetchTeamsConversations,
  fetchTeamsMessages,
  type TeamsApiDeps,
  type TeamsMessagePage,
} from "./teamsApi.ts";
import {
  type ParsedTeamsConversation,
  resolveTeamsConversationName,
} from "./teamsConversations.ts";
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

interface NamedTeamsConversation extends ParsedTeamsConversation {
  readonly name: string;
}

function isSelfSender(account: DiscoveredTeamsAccount, senderSubjectId: string): boolean {
  return senderSubjectId.toLowerCase().includes(account.oid.toLowerCase());
}

function findKnownSenderName(
  store: StoreDb,
  accountId: string,
  mri: string | undefined,
): string | undefined {
  if (mri === undefined) return undefined;
  return sqlGet<{ readonly sender_name: string }>(
    store.db,
    `SELECT sender_name FROM items
     WHERE account_id = ? AND sender_subject_id LIKE ? ORDER BY created_at DESC LIMIT 1`,
    accountId,
    `%${mri}`,
  )?.sender_name;
}

function listStoredSenderNames(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  conv: ParsedTeamsConversation,
): ReadonlyArray<string> {
  return sqlAll<{ readonly sender_name: string; readonly sender_subject_id: string }>(
    store.db,
    `SELECT sender_name, sender_subject_id FROM items
     WHERE account_id = ? AND container_id = ? AND (flags_mask & 8) = 0
     GROUP BY sender_subject_id ORDER BY MAX(created_at) DESC LIMIT 20`,
    account.accountId,
    buildChatContainerId(account.accountId, conv.externalId),
  )
    .filter((row) => !isSelfSender(account, row.sender_subject_id))
    .map((row) => row.sender_name);
}

function nameTeamsConversation(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  conv: ParsedTeamsConversation,
  messages: ReadonlyArray<ParsedChatMessage>,
): NamedTeamsConversation {
  const otherSenders = [
    ...messages
      .filter((msg) => !isSelfSender(account, msg.senderSubjectId))
      .map((msg) => msg.senderName),
    ...listStoredSenderNames(store, account, conv),
  ];
  const knownPeer =
    otherSenders.length === 0
      ? findKnownSenderName(store, account.accountId, conv.peerMri)
      : undefined;
  const senders = knownPeer === undefined ? otherSenders : [knownPeer];
  return { ...conv, name: resolveTeamsConversationName(conv, senders) };
}

function toChatContainer(
  account: DiscoveredTeamsAccount,
  conv: NamedTeamsConversation,
): SyncedChatContainer {
  return {
    accountId: account.accountId,
    source: "teams",
    kind: conv.kind,
    externalId: conv.externalId,
    workspaceName: conv.workspaceName,
    name: conv.name,
    topic: conv.topic,
    unreadCount: conv.unreadCount,
    memberCount: conv.memberCount,
    metaJson: "{}",
    identity: {
      subjectId: conv.externalId,
      kind: "mri",
      value: conv.peerMri ?? conv.externalId,
    },
  };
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
  const listed = await fetchTeamsConversations(session, deps);
  const conversations = [
    ...listed.filter((conv) => conv.lastMessageMs > 0).slice(0, MAX_CONVERSATIONS_PER_TENANT),
    ...listed.filter((conv) => conv.lastMessageMs === 0),
  ];
  let messagesSynced = 0;
  for (const parsedConv of conversations) {
    let page: TeamsMessagePage = { messages: [], deletedExternalIds: [] };
    try {
      page = await fetchTeamsMessages(session, parsedConv.externalId, deps);
    } catch {
      page = { messages: [], deletedExternalIds: [] };
    }
    const conv = nameTeamsConversation(store, account, parsedConv, page.messages);
    storeChatConversation(store, toChatContainer(account, conv), {
      accountLabel: conv.workspaceName,
      messages: page.messages,
      findDeleted: () => page.deletedExternalIds,
      isSelf: (senderSubjectId) => isSelfSender(account, senderSubjectId),
    });
    messagesSynced += page.messages.length;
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
