import type {
  AccountSummary,
  ChatChannel,
  DirectMessageThread,
} from "../../workspace/workspaceTypes.ts";

type Chat = ChatChannel | DirectMessageThread;

/**
 * Says where the chats are that have the same name as another: the workspace or team, with the
 * account too when a chat in another account is in one with the same name.
 */
export function findPlacesOfNamesakes(
  chats: ReadonlyArray<Chat>,
  accounts: ReadonlyArray<AccountSummary>,
): ReadonlyMap<string, string> {
  const addresses = new Map(accounts.map((account) => [String(account.id), account.address]));
  const shown = chats.filter((chat) => !chat.isRepeated);
  const places = new Map<string, string>();
  for (const namesakes of Map.groupBy(shown, ({ name }) => name).values()) {
    if (namesakes.length === 1) continue;
    for (const { id, accountId, workspaceName } of namesakes) {
      const isInOtherAccount = namesakes.some(
        (other) => other.workspaceName === workspaceName && other.accountId !== accountId,
      );
      places.set(
        id,
        isInOtherAccount ? `${addresses.get(accountId) ?? ""} · ${workspaceName}` : workspaceName,
      );
    }
  }
  return places;
}
