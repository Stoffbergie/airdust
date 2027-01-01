// @effect-diagnostics globalDate:off
import { forgetEarlierDeletion } from "../../chat/messages/chatDeletedMessages.ts";
import type { ParsedChatMessage } from "../../chat/messages/chatMessage.ts";
import { buildChatMessageId } from "../../chat/store/messages/chatMessageStore.ts";
import type {
  ChatDriver,
  ChatMessagePage,
  ChatPosition,
  ChatReactionChange,
} from "../../chat/sync/chatDriver.ts";
import {
  fetchTeamsMessages,
  requestTeams,
  type TeamsApiDeps,
  type TeamsAuthSession,
  type TeamsMessagePage,
} from "../teamsApi.ts";
import { noteTeamsConversationRead } from "../teamsList.ts";

/** Teams only pages back from where it left off, so reaching old messages can take several pages. */
const MAX_PAGES_PER_REQUEST = 10;

const olderPageByConversation = new Map<
  string,
  { readonly url: string; readonly fromMs: number }
>();

/** Fetches the messages before a moment, walking back from the closest page already known. */
async function fetchOlderTeamsMessages(
  session: TeamsAuthSession,
  conversationId: string,
  before: ChatPosition,
  deps?: TeamsApiDeps,
): Promise<TeamsMessagePage> {
  const key = `${session.tenantId}:${session.oid}:${conversationId}`;
  const known = olderPageByConversation.get(key);
  let url = known !== undefined && known.fromMs >= before.ms ? known.url : undefined;
  const pages: Array<TeamsMessagePage> = [];
  while (pages.length < MAX_PAGES_PER_REQUEST) {
    const page = await fetchTeamsMessages(session, conversationId, deps, url);
    pages.push(page);
    olderPageByConversation.set(key, { url: page.olderUrl, fromMs: page.completeFromMs });
    if (page.completeFromMs < before.ms || page.olderUrl.length === 0) break;
    url = page.olderUrl;
  }
  return {
    messages: pages.flatMap((page) => page.messages),
    deletedExternalIds: pages.flatMap((page) => page.deletedExternalIds),
    completeFromMs: Math.min(...pages.map((page) => page.completeFromMs)),
    olderUrl: pages.at(-1)?.olderUrl ?? "",
  };
}

/** Fetches a thread back to its first message, or as far as Teams lets it. */
async function fetchTeamsThread(
  session: TeamsAuthSession,
  thread: { readonly conversationId: string; readonly rootExternalId: string },
  deps?: TeamsApiDeps,
): Promise<TeamsMessagePage> {
  const { conversationId, rootExternalId } = thread;
  const messages: Array<ParsedChatMessage> = [];
  const deletedExternalIds: Array<string> = [];
  let url: string | undefined;
  for (let count = 0; count < MAX_PAGES_PER_REQUEST && url !== ""; count += 1) {
    const threadId = `${conversationId};messageid=${rootExternalId}`;
    const page = await fetchTeamsMessages(session, threadId, deps, url);
    messages.push(...page.messages);
    deletedExternalIds.push(...page.deletedExternalIds);
    url = page.olderUrl;
  }
  const hasStart =
    deletedExternalIds.includes(rootExternalId) ||
    messages.some((message) => message.externalId === rootExternalId);
  const oldestMs = Math.min(...messages.map((message) => message.createdAtMs));
  return {
    messages,
    deletedExternalIds,
    completeFromMs: hasStart ? 0 : oldestMs,
    olderUrl: url ?? "",
  };
}

/** Moves the read marker of a Teams conversation. */
export async function markTeamsConversationRead(
  session: TeamsAuthSession,
  conversationId: string,
  upTo: ChatPosition,
  deps?: TeamsApiDeps,
): Promise<void> {
  const lastRead = upTo.externalId ?? String(upTo.ms);
  const consumptionhorizon = `${String(upTo.ms)};${String(Date.now())};${lastRead}`;
  await requestTeams(
    session,
    {
      operation: "read marker",
      method: "PUT",
      url: `${session.chatService}/v1/users/ME/conversations/${encodeURIComponent(conversationId)}/properties?name=consumptionhorizon`,
      body: { consumptionhorizon },
    },
    deps,
  );
  const accountKey = `${session.tenantId}:${session.oid}`;
  noteTeamsConversationRead(accountKey, conversationId, consumptionhorizon);
}

/** Adds or removes the person's reaction on a Teams message. */
export async function setTeamsReaction(
  session: TeamsAuthSession,
  message: { readonly conversationId: string; readonly externalId: string },
  { key, isOn, beforeAttempt }: ChatReactionChange,
  deps?: TeamsApiDeps,
): Promise<void> {
  const conversation = encodeURIComponent(message.conversationId);
  await requestTeams(
    session,
    {
      operation: "reaction",
      method: isOn ? "PUT" : "DELETE",
      url: `${session.chatService}/v1/users/ME/conversations/${conversation}/messages/${encodeURIComponent(message.externalId)}/properties?name=emotions`,
      body: { emotions: isOn ? { key, value: Date.now() } : { key } },
      beforeAttempt,
    },
    deps,
  );
}

/** Reads the messages of a tenant. One that was deleted and is there again was undone in Teams. */
export function createTeamsPageReader(
  accountId: string,
  openSession: () => Promise<TeamsAuthSession>,
  deps?: TeamsApiDeps,
): Pick<ChatDriver, "fetchMessages" | "fetchOlderMessages" | "fetchOldThread"> {
  const readPage = async (
    containerExternalId: string,
    fetchPage: (session: TeamsAuthSession) => Promise<TeamsMessagePage>,
  ): Promise<ChatMessagePage> => {
    const askedAtMs = performance.now();
    const page = await fetchPage(await openSession());
    const place = { source: "teams", accountId, containerExternalId } as const;
    for (const { externalId } of page.messages) {
      forgetEarlierDeletion(buildChatMessageId(place, externalId), askedAtMs);
    }
    return { ...page, findDeleted: () => page.deletedExternalIds };
  };
  return {
    fetchMessages: ({ externalId }) =>
      readPage(externalId, (session) => fetchTeamsMessages(session, externalId, deps)),
    fetchOlderMessages: ({ externalId }, before) =>
      readPage(externalId, (session) => fetchOlderTeamsMessages(session, externalId, before, deps)),
    fetchOldThread: ({ externalId: conversationId }, rootExternalId) =>
      readPage(conversationId, (session) =>
        fetchTeamsThread(session, { conversationId, rootExternalId }, deps),
      ),
  };
}
