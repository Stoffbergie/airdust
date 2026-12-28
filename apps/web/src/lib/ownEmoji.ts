import { useEffect, useState, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { OwnEmojiList } from "@airdust/contracts";

export interface OwnEmojiCatalog {
  readonly names: ReadonlySet<string>;
  readonly version: string | undefined;
}

interface CachedOwnEmojiNames {
  readonly catalog: OwnEmojiCatalog;
  readonly revision: number;
}

const EMPTY_CATALOG: OwnEmojiCatalog = { names: new Set(), version: undefined };
const cachedNamesByAccount = new Map<string, CachedOwnEmojiNames>();
const pendingNameReads = new Map<string, Promise<void>>();
const wantedRevisionByAccount = new Map<string, number>();
const listenersByAccount = new Map<string, Set<() => void>>();

function notifyAccount(accountId: string): void {
  for (const listener of listenersByAccount.get(accountId) ?? []) listener();
}

function loadOwnEmojiCatalog(key: string, revision: number): void {
  wantedRevisionByAccount.set(key, Math.max(revision, wantedRevisionByAccount.get(key) ?? -1));
  if (cachedNamesByAccount.get(key)?.revision === revision || pendingNameReads.has(key)) return;
  const run = callDaemonRpc<OwnEmojiList>("chat.listOwnEmoji", { accountId: key, refresh: false })
    .then((list) => {
      const known = cachedNamesByAccount.get(key)?.catalog;
      const isSame = known !== undefined && known.version === list.version;
      const catalog = isSame ? known : { names: new Set(list.names), version: list.version };
      cachedNamesByAccount.set(key, { catalog, revision });
      notifyAccount(key);
    })
    .catch(() => undefined)
    .finally(() => {
      pendingNameReads.delete(key);
      const wanted = wantedRevisionByAccount.get(key);
      if (wanted !== undefined && wanted > revision) loadOwnEmojiCatalog(key, wanted);
    });
  pendingNameReads.set(key, run);
}

function subscribeOwnEmojiNames(accountId: string, listener: () => void): () => void {
  if (accountId.length === 0) return () => undefined;
  const set = listenersByAccount.get(accountId) ?? new Set<() => void>();
  set.add(listener);
  listenersByAccount.set(accountId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) listenersByAccount.delete(accountId);
  };
}

function readCachedOwnEmojiCatalog(accountId: string): OwnEmojiCatalog {
  return cachedNamesByAccount.get(accountId)?.catalog ?? EMPTY_CATALOG;
}

/** Where the picture of an emoji is that a Slack workspace made itself. */
export function ownEmojiUrl(accountId: string | undefined, name: string, version?: string): string {
  const params = new URLSearchParams({ accountId: accountId ?? "", name });
  if (version !== undefined && version.length > 0) params.set("v", version);
  return `/api/own-emoji?${params.toString()}`;
}

function catalogKey(accountId: string | undefined): string {
  return accountId?.startsWith("slack:") === true ? accountId : "";
}

/** Reads the emoji a Slack workspace made again when workspace revisions advance. */
export function useOwnEmojiReading(accountId: string | undefined, revision: number): void {
  const key = catalogKey(accountId);
  useEffect(() => {
    if (key.length === 0 || revision < 0) return;
    loadOwnEmojiCatalog(key, revision);
  }, [key, revision]);
}

/** Cached catalog of known custom Slack emoji for an account, as it was read last. */
export function useOwnEmojiCatalog(accountId: string | undefined): OwnEmojiCatalog {
  const key = catalogKey(accountId);
  return useSyncExternalStore(
    (listener) => subscribeOwnEmojiNames(key, listener),
    () => readCachedOwnEmojiCatalog(key),
  );
}

/** The emoji of one Slack workspace: those known here at once, then what Slack has now. */
export function useOwnEmoji(accountId: string | undefined): OwnEmojiList | undefined {
  const [found, setFound] = useState<OwnEmojiList & { readonly accountId: string }>();
  useEffect(() => {
    if (accountId?.startsWith("slack:") !== true) return undefined;
    let isCurrent = true;
    const load = async (refresh: boolean) => {
      const params = { accountId, refresh };
      const list = await callDaemonRpc<OwnEmojiList>("chat.listOwnEmoji", params);
      if (isCurrent) setFound({ ...list, accountId });
    };
    void load(false)
      .then(() => load(true))
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [accountId]);
  return found?.accountId === accountId ? found : undefined;
}
