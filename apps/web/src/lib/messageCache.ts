import type { Message } from "@teamdust/contracts";

export const DEFAULT_MESSAGE_CACHE_CAPACITY = 50;

export function conversationCacheKey(tenantId: string, conversationId: string): string {
  return `${tenantId}:${conversationId}`;
}

export interface MessageLruCache {
  readonly get: (key: string) => ReadonlyArray<Message> | undefined;
  readonly set: (key: string, messages: ReadonlyArray<Message>) => void;
  readonly has: (key: string) => boolean;
  readonly delete: (key: string) => void;
  readonly clear: () => void;
  readonly size: () => number;
}

/** Creates a bounded LRU cache of conversation message lists. */
export function createMessageLruCache(
  maxEntries = DEFAULT_MESSAGE_CACHE_CAPACITY,
): MessageLruCache {
  const capacity = Math.max(1, maxEntries);
  const store = new Map<string, ReadonlyArray<Message>>();

  return {
    get: (key) => {
      const value = store.get(key);
      if (value === undefined) return undefined;
      store.delete(key);
      store.set(key, value);
      return value;
    },

    set: (key, messages) => {
      if (store.has(key)) {
        store.delete(key);
      }
      store.set(key, messages);
      while (store.size > capacity) {
        const oldestKey = store.keys().next().value;
        if (oldestKey === undefined) break;
        store.delete(oldestKey);
      }
    },

    has: (key) => store.has(key),

    delete: (key) => {
      store.delete(key);
    },

    clear: () => {
      store.clear();
    },

    size: () => store.size,
  };
}
