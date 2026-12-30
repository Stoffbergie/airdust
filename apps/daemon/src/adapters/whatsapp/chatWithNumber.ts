import { KnownFailure } from "@airdust/shared/knownFailure";

import { readDirectMessageIds } from "../../store/ChatMembersQuery.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { persistOpenedChatContainer } from "../chatOpenOrCreatePersist.ts";
import { readChatAccount } from "../chatOpenOrCreateStore.ts";
import { findChatDriver } from "../chatSyncCoordinator.ts";

/**
 * Finds the chat with a phone number, or opens one with somebody the person never wrote to. Nobody
 * notices that: WhatsApp has the chat only once something is sent.
 */
export async function openChatWithNumber(
  store: StoreDb,
  accountId: string,
  digits: string,
): Promise<string> {
  const personId = `${digits}@s.whatsapp.net`;
  const existingId = readDirectMessageIds(store.db, accountId).get(personId);
  if (existingId !== undefined) return existingId;
  const driver = findChatDriver(store, accountId);
  if (driver?.openConversation === undefined) {
    throw new KnownFailure("WhatsApp is not signed in to this account");
  }
  const { externalId } = await driver.openConversation([personId]);
  const { channelId } = persistOpenedChatContainer({
    ctx: { store, onMutate: () => undefined },
    driver,
    account: readChatAccount(store, accountId),
    personKeys: [personId],
    externalId,
    workspaceTeamId: undefined,
  });
  return channelId;
}
