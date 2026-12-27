// @effect-diagnostics globalDate:off
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { isUnnamedChat } from "../../store/unnamedChat.ts";
import { buildChatContainerId, readStoredChatName } from "../chatContainerStore.ts";
import type { ChatDriver, ListedChatConversation } from "../chatDriver.ts";
import { findStoredSenderName } from "../chatMessageStore.ts";
import { type ChatAccountJob, type ChatSourceJobs, syncChatSource } from "../chatSourceSync.ts";
import {
  ensureTeamsSession,
  fetchTeamsConversations,
  fetchTeamsMessages,
  type TeamsApiDeps,
} from "./teamsApi.ts";
import { listStaleTeamsCardContainers } from "./teamsCards.ts";
import {
  type ParsedTeamsConversation,
  resolveTeamsConversationName,
  resolveTeamsTenantName,
} from "./teamsConversations.ts";
import { fetchTeamsFile } from "./teamsFiles.ts";
import {
  fetchOlderTeamsMessages,
  fetchTeamsThread,
  markTeamsConversationRead,
  setTeamsReaction,
} from "./teamsHistory.ts";
import { openTeamsConversation, readProtectedTeamsExternalIds } from "./teamsOpenChat.ts";
import {
  fetchTeamsMemberIds,
  fetchTeamsPeople,
  isTeamsPersonAwaited,
  lookUpTeamsPeople,
  readTeamsPersonName,
} from "./teamsPeople.ts";
import { fetchTeamsPicture } from "./teamsPicture.ts";
import { fetchTeamsPresence } from "./teamsPresence.ts";
import { teamsEmojiToReactionKey } from "./teamsReactions.ts";
import {
  type DiscoveredTeamsAccount,
  discoverUnlockedTeamsAccounts,
  isTeamsSessionUnlocked,
} from "./tokenStore.ts";

/** Lists the people a chat could be named after whose name Teams did not send along. */
function listUnnamedPeople(conv: ParsedTeamsConversation): ReadonlyArray<string> {
  if (conv.kind === "channel" || conv.name !== undefined) return [];
  if (conv.peerMri === undefined) return conv.unnamedMemberIds ?? [];
  return conv.memberNames.length === 0 ? [conv.peerMri] : [];
}

/**
 * Names a chat after who wrote in it, or after its people as looked up. A group keeps the name it
 * has until Teams said who is in it.
 */
function nameConversation(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  conv: ParsedTeamsConversation,
  readOtherSenderNames: () => ReadonlyArray<string>,
): string {
  const { accountId, tenantId } = account;
  const storedName = readStoredChatName(store, buildChatContainerId(accountId, conv.externalId));
  const people = listUnnamedPeople(conv);
  const isAwaited = people.some((mri) => isTeamsPersonAwaited(tenantId, mri));
  if (conv.isGroup && isAwaited && storedName !== undefined && !isUnnamedChat(storedName)) {
    return storedName;
  }
  const lookedUp = people.flatMap((mri) => readTeamsPersonName(tenantId, mri) ?? []);
  const isEveryoneKnown = people.length > 0 && lookedUp.length === people.length;
  const names = isEveryoneKnown ? lookedUp : [...lookedUp, ...readOtherSenderNames()];
  if (names.length > 0 || conv.memberNames.length > 0) {
    return resolveTeamsConversationName(conv, names);
  }
  const senderName =
    conv.peerMri === undefined ? undefined : findStoredSenderName(store, accountId, conv.peerMri);
  const knownName = senderName ?? storedName;
  return resolveTeamsConversationName(conv, knownName === undefined ? [] : [knownName]);
}

function resolveStoredBotPeerMri(
  store: StoreDb,
  accountId: string,
  containerId: string,
  peerMri: string | undefined,
): string | undefined {
  if (peerMri === undefined || !peerMri.startsWith("8:orgid:")) return peerMri;
  const saved = sqlGet<{ readonly value_norm: string }>(
    store.db,
    `SELECT value_norm FROM identity_endpoints WHERE account_id = ? AND dm_id = ? LIMIT 1`,
    accountId,
    containerId,
  );
  if (saved?.value_norm.startsWith("28:") === true) return saved.value_norm;
  const botMri = `28:${peerMri.slice("8:orgid:".length)}`;
  const row = sqlGet<{ readonly ok: number }>(
    store.db,
    `SELECT 1 AS ok FROM (
       SELECT sender_subject_id FROM items
       WHERE container_id = ?
       ORDER BY created_at DESC LIMIT 10
     ) WHERE lower(sender_subject_id) LIKE ? LIMIT 1`,
    containerId,
    `%${botMri}`,
  );
  return row === undefined ? peerMri : botMri;
}

function listConversation(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  conv: ParsedTeamsConversation,
  staleCards: ReadonlySet<string>,
): ListedChatConversation {
  const { accountId } = account;
  const { unnamedMemberIds } = conv;
  const containerId = buildChatContainerId(accountId, conv.externalId);
  const activityKey = staleCards.has(containerId) ? `${conv.activityKey}:cards` : conv.activityKey;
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
    people: [conv.memberNames, unnamedMemberIds],
    nameFrom:
      conv.name === undefined
        ? (readOtherSenderNames) => nameConversation(store, account, conv, readOtherSenderNames)
        : undefined,
    needsNameOf: (senderSubjectId) =>
      unnamedMemberIds?.some((id) => senderSubjectId.toLowerCase().endsWith(id)) ?? true,
    activityKey,
    latestMs: conv.lastMessageMs,
    readUpToMs: conv.readUpToMs,
    lookedAtMs: conv.lookedAtMs,
  };
}

async function listTeamsConversations(
  store: StoreDb,
  account: DiscoveredTeamsAccount,
  openSession: () => ReturnType<typeof ensureTeamsSession>,
  deps?: TeamsApiDeps,
) {
  const fetchedAtMs = Date.now();
  const session = await openSession();
  const listing = await fetchTeamsConversations(session, deps);
  const conversations = listing.conversations.map((conv) => {
    const containerId = buildChatContainerId(account.accountId, conv.externalId);
    const peerMri = resolveStoredBotPeerMri(store, account.accountId, containerId, conv.peerMri);
    return peerMri === conv.peerMri ? conv : { ...conv, peerMri };
  });
  const staleCards = listStaleTeamsCardContainers(store, account.accountId);
  const unnamedPeople = conversations.flatMap(listUnnamedPeople);
  return {
    conversations: conversations.map((conv) => listConversation(store, account, conv, staleCards)),
    isComplete: listing.isComplete,
    protectedExternalIds: readProtectedTeamsExternalIds(
      account.accountId,
      conversations,
      fetchedAtMs,
    ),
    findNames: () => lookUpTeamsPeople(session, unnamedPeople, deps),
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
    selfId: `8:orgid:${account.oid}`,
    isSelf: (senderSubjectId) => senderSubjectId.toLowerCase().includes(account.oid.toLowerCase()),
    listConversations: () => listTeamsConversations(store, account, openSession, deps),
    fetchMessages: async (conversation) => {
      const page = await fetchTeamsMessages(await openSession(), conversation.externalId, deps);
      return { ...page, findDeleted: () => page.deletedExternalIds };
    },
    fetchOlderMessages: async (conversation, before) => {
      const page = await fetchOlderTeamsMessages(
        await openSession(),
        conversation.externalId,
        before,
        deps,
      );
      return { ...page, findDeleted: () => page.deletedExternalIds };
    },
    fetchOldThread: async ({ externalId: conversationId }, rootExternalId) => {
      const thread = { conversationId, rootExternalId };
      const page = await fetchTeamsThread(await openSession(), thread, deps);
      return { ...page, findDeleted: () => page.deletedExternalIds };
    },
    fetchPresence: async (mris, { onSeen }) =>
      fetchTeamsPresence(await openSession(), mris, onSeen, deps),
    fetchMemberIds: async ({ externalId }) =>
      fetchTeamsMemberIds(await openSession(), externalId, deps),
    fetchPeople: async (mris, { onFound }) =>
      fetchTeamsPeople(await openSession(), mris, onFound, deps),
    fetchPicture: async (person) => fetchTeamsPicture(await openSession(), person, deps),
    fetchFile: (url, request) => fetchTeamsFile(openSession, url, request, deps),
    openConversation: async (personIds, _workspaceTeamId, beforeAttempt) =>
      openTeamsConversation(await openSession(), personIds, {
        accountId: account.accountId,
        deps,
        beforeAttempt,
      }),
    markRead: async (conversation, upTo) => {
      const session = await openSession();
      if (!store.safety.allowChatReadMarks) throw new Error("Marking chats read was turned off.");
      await markTeamsConversationRead(session, conversation.externalId, upTo, deps);
    },
    reactionKeyOf: teamsEmojiToReactionKey,
    setReaction: async ({ externalId: conversationId }, externalId, reaction) => {
      const session = await openSession();
      if (!store.allowSend) throw new Error("Sending was turned off.");
      await setTeamsReaction(session, { conversationId, externalId }, reaction, deps);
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
      enabled: true,
      metaJson: JSON.stringify({ tenantId: account.tenantId, oid: account.oid }),
    },
    driver: createTeamsDriver(store, account, deps),
  };
}

/** Lists the signed-in accounts, or nothing when the Teams files cannot be read right now. */
function discoverAccounts(deps?: TeamsApiDeps): ReadonlyArray<DiscoveredTeamsAccount> | undefined {
  try {
    return discoverUnlockedTeamsAccounts(deps?.tokenStoreDeps);
  } catch {
    return undefined;
  }
}

/** Lists the signed-in tenants of the unlocked Teams session. */
export function listTeamsJobs(store: StoreDb, deps?: TeamsApiDeps): ChatSourceJobs {
  const accounts = discoverAccounts(deps);
  return {
    source: "teams",
    jobs: (accounts ?? []).map((account) => toAccountJob(store, account, deps)),
    missingProblem: accounts === undefined ? "unreachable" : "signed_out",
  };
}

/**
 * Syncs unlocked Microsoft Teams tenant accounts, channels, DMs, and recent messages into
 * per-tenant isolated partitions. Never prompts Keychain when locked.
 */
export async function syncLiveTeamsAsync(
  store: StoreDb,
  onChanged?: () => void,
  deps?: TeamsApiDeps,
): Promise<void> {
  if (!isTeamsSessionUnlocked()) return;
  await syncChatSource(store, listTeamsJobs(store, deps), onChanged);
}
