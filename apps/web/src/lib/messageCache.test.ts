import { describe, expect, it } from "vite-plus/test";

import type { Message } from "@teamdust/contracts";

import { conversationCacheKey, createMessageLruCache } from "./messageCache.ts";

function makeMessage(id: string): Message {
  return {
    id,
    conversationId: "19:conv@unq.gbl.spaces",
    tenantId: "tenant-a",
    rootMessageId: null,
    fromMri: "8:orgid:maya",
    fromDisplayName: "Maya Lin",
    contentHtml: `<p>${id}</p>`,
    plainText: id,
    messageType: "RichText/Html",
    createdAt: "2026-12-15T10:00:00.000Z",
    editedAt: null,
    deleted: false,
    isSelf: false,
    subject: null,
    pinned: false,
    bookmarked: false,
    reactions: [],
    attachments: [],
    cards: [],
    quote: null,
    mentions: [],
    replyCount: 0,
    readByCount: 1,
  };
}

describe("messageCache", () => {
  it("enforces bounded LRU eviction and refreshes recency on get", () => {
    const cache = createMessageLruCache(2);
    const k1 = conversationCacheKey("tenant-a", "c1");
    const k2 = conversationCacheKey("tenant-a", "c2");
    const k3 = conversationCacheKey("tenant-a", "c3");

    cache.set(k1, [makeMessage("m1")]);
    cache.set(k2, [makeMessage("m2")]);
    expect(cache.size()).toBe(2);

    expect(cache.get(k1)?.[0]?.id).toBe("m1");

    cache.set(k3, [makeMessage("m3")]);
    expect(cache.size()).toBe(2);
    expect(cache.has(k1)).toBe(true);
    expect(cache.has(k2)).toBe(false);
    expect(cache.has(k3)).toBe(true);

    cache.set(k1, [makeMessage("m1-updated")]);
    expect(cache.get(k1)?.[0]?.id).toBe("m1-updated");

    cache.delete(k1);
    expect(cache.size()).toBe(1);
    cache.clear();
    expect(cache.size()).toBe(0);
  });
});
