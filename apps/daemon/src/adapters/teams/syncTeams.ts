// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { buildChatContainerId, upsertChatContainer } from "../chatContainerStore.ts";
import {
  type ChatInboxCandidate,
  projectChatConversationToInbox,
  refreshContainerReplyCounts,
} from "../chatInboxProjection.ts";
import {
  ensureTeamsSession,
  fetchTeamsConversations,
  fetchTeamsMessages,
  type TeamsApiDeps,
} from "./teamsApi.ts";
import {
  type ParsedTeamsConversation,
  resolveTeamsConversationName,
} from "./teamsConversations.ts";
import type { ParsedTeamsMessage } from "./teamsParser.ts";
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

function buildMessageId(accountId: string, convExternalId: string, externalId: string): string {
  return `teams-msg:${accountId}:${convExternalId}:${externalId}`;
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
  messages: ReadonlyArray<ParsedTeamsMessage>,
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

function upsertTeamsContainer(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  conv: NamedTeamsConversation,
): string {
  return upsertChatContainer(store, {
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
  });
}

function upsertOneTeamsMessage(
  store: StoreDb,
  args: {
    readonly account: DiscoveredTeamsAccount;
    readonly containerId: string;
    readonly conv: NamedTeamsConversation;
    readonly msg: ParsedTeamsMessage;
  },
): ChatInboxCandidate {
  const { msg } = args;
  const itemId = buildMessageId(args.account.accountId, args.conv.externalId, msg.externalId);
  const parentId =
    msg.parentExternalId !== undefined
      ? buildMessageId(args.account.accountId, args.conv.externalId, msg.parentExternalId)
      : undefined;
  const threadId = parentId ?? args.containerId;
  store.upsertItem({
    id: itemId,
    accountId: args.account.accountId,
    source: "teams",
    kind: parentId !== undefined ? "chat_reply" : "chat",
    threadId,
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
    snippet: msg.bodyText,
    bodyText: msg.bodyText,
    flagsMask: msg.isMention ? 16 : 0,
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
    isSelf: isSelfSender(args.account, msg.senderSubjectId),
  };
}

function upsertTeamsMessages(
  store: StoreDb,
  args: {
    readonly account: DiscoveredTeamsAccount;
    readonly containerId: string;
    readonly conv: NamedTeamsConversation;
    readonly messages: ReadonlyArray<ParsedTeamsMessage>;
  },
): number {
  const inboxCandidates = args.messages.map((msg) =>
    upsertOneTeamsMessage(store, {
      account: args.account,
      containerId: args.containerId,
      conv: args.conv,
      msg,
    }),
  );
  refreshContainerReplyCounts(store, args.containerId);
  projectChatConversationToInbox(store, {
    source: "teams",
    accountId: args.account.accountId,
    accountLabel: args.conv.workspaceName,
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
    let messages: ReadonlyArray<ParsedTeamsMessage> = [];
    try {
      messages = await fetchTeamsMessages(session, parsedConv.externalId, deps);
    } catch {
      messages = [];
    }
    store.transaction(() => {
      const conv = nameTeamsConversation(store, account, parsedConv, messages);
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
