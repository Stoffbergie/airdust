import type { AccountSummary } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

/** Whether another WhatsApp account took its place on this Mac, so nothing can be sent there. */
function isReplaced({ source, freshness }: AccountSummary): boolean {
  return source === "whatsapp" && freshness === "reconnect_required";
}

/** Lists the accounts whose chats are still here, but where nothing can be sent. */
export function listReplacedAccountIds(
  accounts: ReadonlyArray<AccountSummary>,
): ReadonlySet<string> {
  return new Set(accounts.filter(isReplaced).map(({ id }) => id));
}

/** Whether there is anyone to write to: a chat, or an account that knows people. */
export function canStartChats(workspace: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<{ readonly accountId: string }>;
  readonly directMessages: ReadonlyArray<{ readonly accountId: string }>;
}): boolean {
  const { accounts, channels, directMessages } = workspace;
  const replacedIds = listReplacedAccountIds(accounts);
  const hasAccount = accounts.some(
    ({ id, source, enabled }) =>
      isChatSource(source) && enabled && !id.endsWith(":detected") && !replacedIds.has(id),
  );
  const chats = [...channels, ...directMessages];
  return hasAccount || chats.some(({ accountId }) => !replacedIds.has(accountId));
}
