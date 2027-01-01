// @effect-diagnostics globalDate:off globalTimers:off
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatPersonView } from "@airdust/contracts";

interface OpenPersonReply {
  readonly person: ChatPersonView | null;
  readonly isReached: boolean;
}

interface CachedPersonEntry {
  readonly person: ChatPersonView | null;
  readonly revision: number;
  readonly refreshedAtMs: number;
}

const MAX_CACHE_ENTRIES = 200;
const REFRESH_TTL_MS = 60_000;
const CHECK_EVERY_MS = 30_000;

const personCache = new Map<string, CachedPersonEntry>();
const pendingReads = new Map<string, Promise<void>>();
const wantedReadRevision = new Map<string, number>();
const pendingRefreshes = new Map<string, Promise<void>>();
const listenersByKey = new Map<string, Set<() => void>>();

function cacheKey(channelId: string, personId: string): string {
  return `${channelId} ${personId}`;
}

function notifyKey(key: string): void {
  for (const listener of listenersByKey.get(key) ?? []) listener();
}

function writeCache(key: string, entry: CachedPersonEntry): void {
  if (personCache.has(key)) personCache.delete(key);
  personCache.set(key, entry);
  if (personCache.size > MAX_CACHE_ENTRIES) {
    const oldest = personCache.keys().next().value;
    if (oldest !== undefined) personCache.delete(oldest);
  }
  notifyKey(key);
}

function subscribeToPerson(key: string, listener: () => void): () => void {
  const existing = listenersByKey.get(key) ?? new Set<() => void>();
  existing.add(listener);
  listenersByKey.set(key, existing);
  return () => {
    existing.delete(listener);
    if (existing.size === 0) listenersByKey.delete(key);
  };
}

function readCachedPerson(key: string): ChatPersonView | null {
  return personCache.get(key)?.person ?? null;
}

function fetchStoredPerson(channelId: string, personId: string, revision: number): void {
  const key = cacheKey(channelId, personId);
  const cached = personCache.get(key);
  if (cached !== undefined && cached.revision >= revision) return;
  wantedReadRevision.set(key, Math.max(revision, wantedReadRevision.get(key) ?? -1));
  if (pendingReads.has(key)) return;
  const startedAt = cached?.refreshedAtMs ?? 0;
  const run = callDaemonRpc<ChatPersonView | null>("chat.getPerson", { channelId, personId })
    .then((person) => {
      const current = personCache.get(key);
      if (current !== undefined && current.revision > revision) return;
      if (
        current !== undefined &&
        current.revision === revision &&
        current.refreshedAtMs > startedAt
      ) {
        return;
      }
      writeCache(key, {
        person: person ?? current?.person ?? null,
        revision,
        refreshedAtMs: current?.refreshedAtMs ?? 0,
      });
    })
    .catch(() => undefined)
    .finally(() => {
      pendingReads.delete(key);
      const wanted = wantedReadRevision.get(key);
      if (wanted !== undefined && wanted > revision) {
        fetchStoredPerson(channelId, personId, wanted);
      } else {
        wantedReadRevision.delete(key);
      }
    });
  pendingReads.set(key, run);
}

function refreshLivePerson(channelId: string, personId: string, revision: number): void {
  const key = cacheKey(channelId, personId);
  const cached = personCache.get(key);
  if (cached !== undefined && Date.now() - cached.refreshedAtMs < REFRESH_TTL_MS) return;
  if (pendingRefreshes.has(key)) return;
  const run = callDaemonRpc<OpenPersonReply>("chat.openPerson", { channelId, personId })
    .then((reply) => {
      const current = personCache.get(key);
      const isFresh = reply.isReached || reply.person?.name !== undefined;
      writeCache(key, {
        person: reply.person ?? current?.person ?? null,
        revision: Math.max(revision, current?.revision ?? 0),
        refreshedAtMs: isFresh ? Date.now() : (current?.refreshedAtMs ?? 0),
      });
    })
    .catch(() => undefined)
    .finally(() => {
      pendingRefreshes.delete(key);
    });
  pendingRefreshes.set(key, run);
}

/** Warms local and live person card details ahead of opening the popover. */
export function prefetchChatPerson(channelId: string, personId: string, revision: number): void {
  if (revision < 0 || channelId.length === 0 || personId.length === 0) return;
  fetchStoredPerson(channelId, personId, revision);
  refreshLivePerson(channelId, personId, revision);
}

/** What is stored about someone, once the read that pointing at them started is done. */
export async function readChatPerson(
  channelId: string,
  personId: string,
  revision: number,
): Promise<ChatPersonView | null> {
  const key = cacheKey(channelId, personId);
  if (readCachedPerson(key) === null) {
    fetchStoredPerson(channelId, personId, revision);
    await pendingReads.get(key);
  }
  return readCachedPerson(key);
}

/**
 * Reads what is stored about someone in a conversation, serving prefetched data immediately and
 * refreshing profile and presence once the card opens, and again while it stays open and in sight.
 */
export function useChatPerson(options: {
  readonly channelId: string;
  readonly personId: string;
  readonly isOpen: boolean;
  readonly revision: number;
}): ChatPersonView | null {
  const { channelId, personId, isOpen, revision } = options;
  const key = cacheKey(channelId, personId);
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeToPerson(key, onStoreChange),
    [key],
  );
  const getSnapshot = useCallback(() => readCachedPerson(key), [key]);
  const person = useSyncExternalStore(subscribe, getSnapshot);

  useEffect(() => {
    if (!isOpen || revision < 0 || channelId.length === 0 || personId.length === 0) return;
    fetchStoredPerson(channelId, personId, revision);
    refreshLivePerson(channelId, personId, revision);
  }, [isOpen, channelId, personId, revision]);

  useEffect(() => {
    if (!isOpen || revision < 0 || channelId.length === 0 || personId.length === 0) return;
    const timer = setInterval(() => {
      if (!document.hidden) refreshLivePerson(channelId, personId, revision);
    }, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [isOpen, channelId, personId, revision]);

  return person;
}

/** Whether someone was read at this revision or later, and not only before it. */
export function useIsChatPersonCurrent(
  channelId: string,
  personId: string,
  revision: number,
): boolean {
  const key = cacheKey(channelId, personId);
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeToPerson(key, onStoreChange),
    [key],
  );
  return useSyncExternalStore(subscribe, () => (personCache.get(key)?.revision ?? -1) >= revision);
}
