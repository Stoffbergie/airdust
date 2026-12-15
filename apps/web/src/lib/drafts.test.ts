import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  buildDraftKey,
  loadComposerDraft,
  migrateLegacyOutboxToDrafts,
  removeInFlightPendingDraft,
  saveComposerDraft,
  saveInFlightPendingDraft,
} from "./drafts.ts";

interface FakeDraftWindow {
  readonly localStorage: {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
  };
}

function installFakeStorage(options?: {
  readonly initial?: Record<string, string>;
  readonly failWrites?: boolean;
}) {
  const store = new Map<string, string>(Object.entries(options?.initial ?? {}));
  const failWrites = options?.failWrites ?? false;
  (globalThis as unknown as { window?: FakeDraftWindow }).window = {
    localStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        if (failWrites) throw new Error("QuotaExceededError");
        store.set(key, value);
      },
      removeItem: (key) => {
        store.delete(key);
      },
    },
  };
  return store;
}

afterEach(() => {
  delete (globalThis as unknown as { window?: FakeDraftWindow }).window;
});

describe("migrateLegacyOutboxToDrafts", () => {
  it("migrates legacy outbox entries into composer drafts without overwriting existing drafts", () => {
    const legacy = JSON.stringify([
      {
        id: "outbox-1",
        tenantId: "t1",
        conversationId: "c1",
        rootMessageId: null,
        html: "<p>Queued message</p>",
        plainText: "Queued message",
        subject: "Status",
        mentions: [{ mri: "8:orgid:1", displayName: "Maya" }],
        status: "failed",
      },
      {
        id: "outbox-2",
        tenantId: "t1",
        conversationId: "c2",
        rootMessageId: "root-9",
        html: "<p>Thread reply</p>",
        plainText: "Thread reply",
        subject: null,
        mentions: [],
        status: "pending",
      },
    ]);
    const store = installFakeStorage({ initial: { "teamdust.outbox.v1": legacy } });
    saveComposerDraft(buildDraftKey("t1", "c1"), {
      html: "<p>Newer typing</p>",
      text: "Newer typing",
      subject: "",
      mentions: [],
      updatedAt: 1,
    });

    expect(migrateLegacyOutboxToDrafts()).toBe(2);
    expect(store.has("teamdust.outbox.v1")).toBe(false);

    const merged = loadComposerDraft(buildDraftKey("t1", "c1"));
    expect(merged?.text).toBe("Queued message\nNewer typing");
    expect(merged?.html).toBe("<p>Queued message</p><p>Newer typing</p>");
    expect(merged?.subject).toBe("Status");
    expect(merged?.mentions).toHaveLength(1);

    const threadDraft = loadComposerDraft(buildDraftKey("t1", "c2", "root-9"));
    expect(threadDraft?.text).toBe("Thread reply");
  });

  it("keeps legacy outbox intact if writing migrated drafts fails", () => {
    const legacy = JSON.stringify([
      {
        id: "outbox-1",
        tenantId: "t1",
        conversationId: "c1",
        rootMessageId: null,
        html: "<p>Keep me</p>",
        plainText: "Keep me",
        subject: null,
        mentions: [],
        status: "failed",
      },
    ]);
    const store = installFakeStorage({
      initial: { "teamdust.outbox.v1": legacy },
      failWrites: true,
    });

    expect(migrateLegacyOutboxToDrafts()).toBe(0);
    expect(store.get("teamdust.outbox.v1")).toBe(legacy);
  });

  it("recovers unconfirmed in-flight sends as drafts on reload and drops confirmed ones", () => {
    const store = installFakeStorage();
    saveInFlightPendingDraft({
      id: "msg-1",
      tenantId: "t1",
      conversationId: "c1",
      rootMessageId: null,
      html: "<p>Sent offline</p>",
      plainText: "Sent offline",
      subject: null,
      mentions: [],
    });
    saveInFlightPendingDraft({
      id: "msg-2",
      tenantId: "t1",
      conversationId: "c2",
      rootMessageId: null,
      html: "<p>Confirmed</p>",
      plainText: "Confirmed",
      subject: null,
      mentions: [],
    });
    removeInFlightPendingDraft("msg-2");

    expect(migrateLegacyOutboxToDrafts()).toBe(1);
    expect(store.has("teamdust:inflight:v1")).toBe(false);
    expect(loadComposerDraft(buildDraftKey("t1", "c1"))?.text).toBe("Sent offline");
    expect(loadComposerDraft(buildDraftKey("t1", "c2"))).toBeNull();
  });

  it("preserves chronological send order and skips sends owned by an active sibling tab", () => {
    const now = Date.now();
    const store = installFakeStorage({
      initial: {
        "teamdust:tabHeartbeats:v1": JSON.stringify({
          "tab-live-sibling": now - 2_000,
          "tab-dead-sibling": now - 90_000,
        }),
        "teamdust:inflight:v1": JSON.stringify([
          {
            id: "m1",
            tenantId: "t1",
            conversationId: "c1",
            rootMessageId: null,
            html: "<p>First</p>",
            plainText: "First",
            subject: null,
            mentions: [],
            tabId: "tab-dead-sibling",
            savedAtMs: now - 95_000,
          },
          {
            id: "m2",
            tenantId: "t1",
            conversationId: "c1",
            rootMessageId: null,
            html: "<p>Second</p>",
            plainText: "Second",
            subject: null,
            mentions: [],
            tabId: "tab-dead-sibling",
            savedAtMs: now - 94_000,
          },
          {
            id: "m3",
            tenantId: "t1",
            conversationId: "c2",
            rootMessageId: null,
            html: "<p>Still live</p>",
            plainText: "Still live",
            subject: null,
            mentions: [],
            tabId: "tab-live-sibling",
            savedAtMs: now - 60_000,
          },
        ]),
      },
    });
    saveComposerDraft(buildDraftKey("t1", "c1"), {
      html: "<p>Third</p>",
      text: "Third",
      subject: "",
      mentions: [],
      updatedAt: 1,
    });

    expect(migrateLegacyOutboxToDrafts()).toBe(2);
    expect(loadComposerDraft(buildDraftKey("t1", "c1"))?.text).toBe("First\nSecond\nThird");
    expect(loadComposerDraft(buildDraftKey("t1", "c2"))).toBeNull();
    expect(JSON.parse(store.get("teamdust:inflight:v1") ?? "[]")).toHaveLength(1);
  });
});
