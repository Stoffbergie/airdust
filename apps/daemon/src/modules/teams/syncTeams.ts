// @effect-diagnostics globalDate:off
import type { StoreDb } from "../../store/StoreDb.ts";
import { inSteps, runSteps } from "../../sync/storeSteps.ts";
import { buildChatContainerId } from "../chat/store/list/chatContainerStore.ts";
import type { ChatDriver, ListedChatConversation } from "../chat/sync/chatDriver.ts";
import {
  type ChatAccountJob,
  type ChatSourceJobs,
  syncChatSource,
} from "../chat/sync/chatSourceSync.ts";
import { fetchTeamsFile } from "./files/teamsFiles.ts";
import { fetchCompanyEmojiPicture, learnStoredCompanyEmoji } from "./messages/teamsCompanyEmoji.ts";
import { createTeamsPageReader, markTeamsConversationRead } from "./messages/teamsHistory.ts";
import { createTeamsMessageChanger } from "./messages/teamsMessageChanges.ts";
import { linkOlderQuotes, resetStaleTeamsCardContainers } from "./messages/teamsStoredMessages.ts";
import { lookUpTeamsPeople } from "./people/teamsPeople.ts";
import { createTeamsPeopleReader } from "./people/teamsPeopleReader.ts";
import {
  type DiscoveredTeamsAccount,
  discoverUnlockedTeamsAccounts,
  isTeamsSessionUnlocked,
  listSharePointSignIns,
} from "./signIn/tokenStore.ts";
import { ensureTeamsSession, fetchTeamsConversations, type TeamsApiDeps } from "./teamsApi.ts";
import { listUnnamedPeople, nameConversation } from "./teamsConversationNames.ts";
import { type ParsedTeamsConversation, resolveTeamsTenantName } from "./teamsConversations.ts";
import { openTeamsConversation, readProtectedTeamsExternalIds } from "./teamsOpenChat.ts";

/** Who the messages of a chat said it is with, by chat, for the person that Teams lists. */
const knownPeers = new Map<string, { readonly listed: string; readonly peer: string }>();

function findStoredBotPeerMri(
  store: StoreDb,
  accountId: string,
  containerId: string,
  peerMri: string,
): string {
  const saved = store.db
    .prepare(`SELECT value_norm FROM identity_endpoints WHERE account_id = ? AND dm_id = ? LIMIT 1`)
    .get(accountId, containerId) as { readonly value_norm: string } | undefined;
  if (saved?.value_norm.startsWith("28:") === true) return saved.value_norm;
  const botMri = `28:${peerMri.slice("8:orgid:".length)}`;
  const row = store.db
    .prepare(
      `SELECT 1 AS ok FROM (
       SELECT sender_subject_id FROM items
       WHERE container_id = ?
       ORDER BY created_at DESC LIMIT 10
     ) WHERE lower(sender_subject_id) LIKE ? LIMIT 1`,
    )
    .get(containerId, `%${botMri}`);
  return row === undefined ? peerMri : botMri;
}

/** A bot can be listed like a person. Its messages tell, so they are read again once some arrived. */
function resolveStoredBotPeerMri(
  store: StoreDb,
  accountId: string,
  containerId: string,
  peerMri: string | undefined,
): string | undefined {
  if (peerMri === undefined || !peerMri.startsWith("8:orgid:")) {
    knownPeers.delete(containerId);
    return peerMri;
  }
  const known = knownPeers.get(containerId);
  if (known?.listed === peerMri && store.chatListings.isUntouched(containerId)) return known.peer;
  const peer = findStoredBotPeerMri(store, accountId, containerId, peerMri);
  knownPeers.set(containerId, { listed: peerMri, peer });
  return peer;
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
    people: [conv.memberNames, unnamedMemberIds],
    nameFrom:
      conv.name === undefined
        ? (readOtherSenderNames) => nameConversation(store, account, conv, readOtherSenderNames)
        : undefined,
    needsNameOf: (senderSubjectId) =>
      unnamedMemberIds?.some((id) => senderSubjectId.toLowerCase().endsWith(id)) ?? true,
    activityKey: conv.activityKey,
    latestMs: conv.lastMessageMs,
    readUpToMs: conv.readUpToMs,
    lookedAtMs: conv.lookedAtMs,
    isMuted: conv.isMuted,
    notifiesAll: conv.notifiesAll,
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
  store.chatListings.forgetChanged();
  const conversations: Array<ParsedTeamsConversation> = [];
  const addConversation = (conv: ParsedTeamsConversation): void => {
    const containerId = buildChatContainerId(account.accountId, conv.externalId);
    const peerMri = resolveStoredBotPeerMri(store, account.accountId, containerId, conv.peerMri);
    conversations.push(peerMri === conv.peerMri ? conv : { ...conv, peerMri });
  };
  await runSteps(inSteps(store, listing.conversations, addConversation));
  resetStaleTeamsCardContainers(store, account.accountId);
  learnStoredCompanyEmoji(store, account.accountId);
  const unnamedPeople = conversations.flatMap(listUnnamedPeople);
  return {
    conversations: conversations.map((conv) => listConversation(store, account, conv)),
    isComplete: listing.isComplete,
    isCut: listing.isCut,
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
    ...createTeamsPageReader(account.accountId, openSession, deps),
    improveOlderMessages: () => linkOlderQuotes(store, account.accountId, openSession, deps),
    ...createTeamsPeopleReader(openSession, deps),
    fetchFile: (url, request) => fetchTeamsFile({ ...account, openSession }, url, request, deps),
    fetchOwnEmojiPicture: async (key, signal) =>
      fetchCompanyEmojiPicture(await openSession(), key, signal, deps),
    openConversation: async (personIds, _workspaceTeamId, beforeAttempt) =>
      openTeamsConversation(await openSession(), personIds, {
        accountId: account.accountId,
        deps,
        beforeAttempt,
      }),
    markRead: async (conversation, upTo) =>
      markTeamsConversationRead(await openSession(), conversation.externalId, upTo, deps),
    ...createTeamsMessageChanger(store, account.accountId, openSession, deps),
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
      metaJson: JSON.stringify({
        tenantId: account.tenantId,
        oid: account.oid,
        fileHosts: listSharePointSignIns(account, deps?.tokenStoreDeps).map(({ host }) => host),
      }),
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
