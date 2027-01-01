import type { StoreDb } from "../../store/StoreDb.ts";
import { buildChatContainerId, readStoredChatName } from "../chat/store/list/chatContainerStore.ts";
import { isUnnamedChat } from "../chat/store/list/unnamedChat.ts";
import { findStoredSenderName } from "../chat/store/messages/chatMessageStore.ts";
import { isTeamsPersonAwaited, readTeamsPersonName } from "./people/teamsPeople.ts";
import type { DiscoveredTeamsAccount } from "./signIn/tokenStore.ts";
import {
  type ParsedTeamsConversation,
  resolveTeamsConversationName,
} from "./teamsConversations.ts";

/** Lists the people a chat could be named after whose name Teams did not send along. */
export function listUnnamedPeople(conv: ParsedTeamsConversation): ReadonlyArray<string> {
  if (conv.kind === "channel" || conv.name !== undefined) return [];
  if (conv.peerMri === undefined) return conv.unnamedMemberIds ?? [];
  return conv.memberNames.length === 0 ? [conv.peerMri] : [];
}

/**
 * Names a chat after who wrote in it, or after its people as looked up. A group keeps the name it
 * has until Teams said who is in it.
 */
export function nameConversation(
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
