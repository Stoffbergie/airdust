import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  enqueueOutboxItem,
  getAllOutboxItems,
  OUTBOX_TAB_ID,
  refreshOutboxFromStorage,
  removeOutboxItem,
  resetOutboxMemoryCache,
  updateOutboxItem,
} from "./outbox.ts";

interface FakeStorageWindow {
  readonly localStorage: {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
  };
  readonly addEventListener: (type: string, listener: (event: StorageEvent) => void) => void;
}

function installFakeWindow(options?: {
  readonly initial?: Record<string, string>;
  readonly failWrites?: boolean;
}) {
  const store = new Map<string, string>(Object.entries(options?.initial ?? {}));
  let failWrites = options?.failWrites ?? false;
  const listeners = new Set<(event: StorageEvent) => void>();
  const fakeWindow: FakeStorageWindow = {
    localStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        if (failWrites) throw new Error("QuotaExceededError");
        store.set(key, value);
      },
      removeItem: (key) => {
        if (failWrites) throw new Error("QuotaExceededError");
        store.delete(key);
      },
    },
    addEventListener: (type, listener) => {
      if (type === "storage") listeners.add(listener);
    },
  };
  (globalThis as unknown as { window?: FakeStorageWindow }).window = fakeWindow;
  resetOutboxMemoryCache();
  return {
    store,
    setFailWrites: (next: boolean) => {
      failWrites = next;
    },
    emitStorage: (key: string | null) => {
      for (const listener of listeners) {
        listener({ key } as StorageEvent);
      }
    },
  };
}

afterEach(() => {
  delete (globalThis as unknown as { window?: FakeStorageWindow }).window;
  resetOutboxMemoryCache();
});

describe("outbox", () => {
  it("preserves memory-only items across refresh, update, and removal when writes throw", () => {
    installFakeWindow({ failWrites: true });

    const queued = enqueueOutboxItem({
      tenantId: "t1",
      conversationId: "c1",
      html: "<p>hello</p>",
      plainText: "hello",
      mentions: [],
    });
    expect(queued.persisted).toBe(false);
    expect(queued.ownerTabId).toBe(OUTBOX_TAB_ID);

    const refreshed = refreshOutboxFromStorage();
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0]?.id).toBe(queued.id);
    expect(refreshed[0]?.status).toBe("pending");

    updateOutboxItem(queued.id, { status: "sending", error: null });
    expect(refreshOutboxFromStorage()[0]?.status).toBe("sending");

    const removed = removeOutboxItem(queued.id);
    expect(removed?.id).toBe(queued.id);
    expect(refreshOutboxFromStorage()).toHaveLength(0);
  });

  it("keeps reload-interrupted sending items retryable across refresh without clobbering storage", () => {
    const storedSending = JSON.stringify([
      {
        id: "outbox-interrupted",
        ownerTabId: "tab-previous",
        sendingStartedAtMs: Date.now() - 2_000,
        tenantId: "t1",
        conversationId: "c1",
        rootMessageId: null,
        html: "<p>retry me</p>",
        plainText: "retry me",
        mentions: [],
        subject: null,
        replyTo: null,
        createdAt: new Date().toISOString(),
        sendAfterMs: Date.now() - 5_000,
        status: "sending",
        autoRetry: false,
        error: null,
      },
    ]);
    const env = installFakeWindow({ initial: { "teamdust.outbox.v1": storedSending } });

    const initial = getAllOutboxItems();
    expect(initial).toHaveLength(1);
    expect(initial[0]?.status).toBe("failed");
    expect(initial[0]?.error).toContain("interrupted by reload");
    expect(env.store.get("teamdust.outbox.v1")).toBe(storedSending);

    const beforeRetry = refreshOutboxFromStorage();
    expect(beforeRetry).toHaveLength(1);
    expect(beforeRetry[0]?.status).toBe("failed");

    updateOutboxItem("outbox-interrupted", {
      ownerTabId: OUTBOX_TAB_ID,
      status: "sending",
      error: null,
    });
    expect(refreshOutboxFromStorage()[0]?.status).toBe("sending");
    expect(refreshOutboxFromStorage()[0]?.ownerTabId).toBe(OUTBOX_TAB_ID);

    env.store.delete("teamdust.outbox.v1");
    env.emitStorage("teamdust.outbox.v1");
    expect(getAllOutboxItems()).toHaveLength(0);
  });

  it("drops unpersisted local updates when another tab removes the stored item", () => {
    const env = installFakeWindow();
    const queued = enqueueOutboxItem({
      tenantId: "t1",
      conversationId: "c1",
      html: "<p>sync me</p>",
      plainText: "sync me",
      mentions: [],
    });
    expect(queued.persisted).toBe(true);

    env.setFailWrites(true);
    updateOutboxItem(queued.id, { status: "failed", error: "Temporary failure" });
    expect(refreshOutboxFromStorage()[0]?.status).toBe("failed");

    env.store.delete("teamdust.outbox.v1");
    env.emitStorage("teamdust.outbox.v1");
    expect(getAllOutboxItems()).toHaveLength(0);
    expect(refreshOutboxFromStorage()).toHaveLength(0);
  });
});
