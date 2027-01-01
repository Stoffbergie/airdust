/**
 * Teams tenants and Slack workspaces that were never read to the end. Lives in memory only, so
 * after a restart one that stopped halfway just says that it cannot be read until it is.
 */
const unfinished = new Set<string>();

export function beginFirstChatRead(accountId: string): void {
  unfinished.add(accountId);
}

export function endFirstChatRead(accountId: string): void {
  unfinished.delete(accountId);
}

export function isFirstChatRead(accountId: string): boolean {
  return unfinished.has(accountId);
}
