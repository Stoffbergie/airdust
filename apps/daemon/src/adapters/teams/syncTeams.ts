import type { StoreDb } from "../../store/StoreDb.ts";
import type { ChatDriver, ListedChatConversation } from "../chatDriver.ts";
import { findStoredSenderName } from "../chatMessageStore.ts";
import { type ChatAccountJob, syncChatSource } from "../chatSourceSync.ts";
import {
  ensureTeamsSession,
  fetchTeamsConversations,
  fetchTeamsMessages,
  type TeamsApiDeps,
} from "./teamsApi.ts";
import {
  type ParsedTeamsConversation,
  resolveTeamsConversationName,
  resolveTeamsTenantName,
} from "./teamsConversations.ts";
import {
  type DiscoveredTeamsAccount,
  discoverUnlockedTeamsAccounts,
  isTeamsSessionUnlocked,
} from "./tokenStore.ts";

/** Outcome summary of a live Microsoft Teams sync pass. */
export interface TeamsSyncOutcome {
  readonly unlocked: boolean;
  readonly accountsSynced: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
}

function listConversation(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  conv: ParsedTeamsConversation,
): ListedChatConversation {
  const { accountId } = account;
  const { unnamedMemberIds } = conv;
  return {
    container: {
      accountId,
      source: "teams",
      kind: conv.kind,
      externalId: conv.externalId,
      workspaceName: conv.workspaceName,
      name: conv.name ?? "",
      topic: conv.topic,
      memberCount: conv.memberCount,
      identity: {
        subjectId: conv.externalId,
        kind: "mri",
        value: conv.peerMri ?? conv.externalId,
      },
    },
    nameFrom: (otherSenderNames) => {
      const knownPeer =
        otherSenderNames.length === 0
          ? findStoredSenderName(store, accountId, conv.peerMri)
          : undefined;
      const names = knownPeer === undefined ? otherSenderNames : [knownPeer];
      return resolveTeamsConversationName(conv, names);
    },
    needsNameOf: (senderSubjectId) =>
      unnamedMemberIds?.some((id) => senderSubjectId.toLowerCase().endsWith(id)) ?? true,
    activityKey: conv.activityKey,
    latestMs: conv.lastMessageMs,
    readUpToMs: conv.readUpToMs,
  };
}

/** Reads one signed-in Teams tenant. */
function createTeamsDriver(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  deps?: TeamsApiDeps,
): ChatDriver {
  const openSession = () => ensureTeamsSession(account.tenantId, account.oid, deps);
  return {
    source: "teams",
    accountId: account.accountId,
    isSelf: (senderSubjectId) => senderSubjectId.toLowerCase().includes(account.oid.toLowerCase()),
    listConversations: async () => {
      const listing = await fetchTeamsConversations(await openSession(), deps);
      return {
        conversations: listing.conversations.map((conv) => listConversation(store, account, conv)),
        isComplete: listing.isComplete,
        warnings: [],
      };
    },
    fetchMessages: async (conversation) => {
      const page = await fetchTeamsMessages(await openSession(), conversation.externalId, deps);
      return { ...page, findDeleted: () => page.deletedExternalIds };
    },
  };
}

function toAccountJob(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  deps?: TeamsApiDeps,
): ChatAccountJob {
  return {
    account: {
      id: account.accountId,
      source: "teams",
      displayName: account.displayName,
      label: resolveTeamsTenantName(account.upn),
      address: account.upn,
      isPersonal: false,
      freshness: "live",
      enabled: true,
      signatureText: "",
      metaJson: JSON.stringify({ tenantId: account.tenantId, oid: account.oid }),
    },
    driver: createTeamsDriver(store, account, deps),
  };
}

function discoverAccounts(deps?: TeamsApiDeps): ReadonlyArray<DiscoveredTeamsAccount> {
  try {
    return discoverUnlockedTeamsAccounts(deps?.tokenStoreDeps);
  } catch {
    return [];
  }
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
  const jobs = discoverAccounts(deps).map((account) => toAccountJob(store, account, deps));
  if (jobs.length > 0) {
    store.db.prepare(`DELETE FROM accounts WHERE id = 'teams:local:detected'`).run();
  }
  const result = await syncChatSource(store, jobs);
  return {
    unlocked: true,
    accountsSynced: result.accountsSynced,
    channelsSynced: result.channelsSynced,
    messagesSynced: result.messagesSynced,
  };
}
