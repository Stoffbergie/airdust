import { describe, expect, it } from "vite-plus/test";

import type { Conversation, Message } from "@teamdust/contracts";

import {
  applyConfirmedSendPreview,
  EMPTY_MESSAGE_PAGINATION,
  patchConversation,
  pruneConfirmedPendingMessages,
  resolveFirstPagePagination,
} from "./optimisticState.ts";

function makeConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: "19:conv-1@unq.gbl.spaces",
    tenantId: "tenant-a",
    kind: "dm",
    title: "Maya Lin",
    teamId: null,
    teamName: null,
    channelName: null,
    lastMessageText: "Initial preview",
    lastMessageAt: "2026-12-15T10:00:00.000Z",
    lastMessageFrom: "Maya Lin",
    unreadCount: 1,
    isUnread: true,
    favorite: false,
    muted: false,
    saved: false,
    snoozedUntil: null,
    memberCount: 2,
    members: [],
    otherMri: "8:orgid:maya",
    consumptionHorizon: null,
    ...overrides,
  };
}

describe("optimisticState", () => {
  it("updates hasMore and nextBefore on first-page SWR refresh until older pages are loaded", () => {
    const initialCached = resolveFirstPagePagination(
      EMPTY_MESSAGE_PAGINATION,
      {
        tenantId: "tenant-a",
        conversationId: "19:conv-1@unq.gbl.spaces",
        hasMore: false,
        nextBefore: null,
      },
      false,
    );
    expect(initialCached).toEqual({
      tenantId: "tenant-a",
      conversationId: "19:conv-1@unq.gbl.spaces",
      hasMore: false,
      nextBefore: null,
      loadedOlderPages: false,
    });

    const afterSwr = resolveFirstPagePagination(
      initialCached,
      {
        tenantId: "tenant-a",
        conversationId: "19:conv-1@unq.gbl.spaces",
        hasMore: true,
        nextBefore: "2026-12-15T09:00:00.000Z|msg-50",
      },
      true,
    );
    expect(afterSwr).toEqual({
      tenantId: "tenant-a",
      conversationId: "19:conv-1@unq.gbl.spaces",
      hasMore: true,
      nextBefore: "2026-12-15T09:00:00.000Z|msg-50",
      loadedOlderPages: false,
    });

    const afterOlderPage = {
      ...afterSwr,
      hasMore: false,
      nextBefore: null,
      loadedOlderPages: true,
    };
    const afterSwrWithOlderLoaded = resolveFirstPagePagination(
      afterOlderPage,
      {
        tenantId: "tenant-a",
        conversationId: "19:conv-1@unq.gbl.spaces",
        hasMore: true,
        nextBefore: "2026-12-15T09:05:00.000Z|msg-55",
      },
      true,
    );
    expect(afterSwrWithOlderLoaded).toBe(afterOlderPage);

    const afterFullReload = resolveFirstPagePagination(
      afterOlderPage,
      {
        tenantId: "tenant-a",
        conversationId: "19:conv-1@unq.gbl.spaces",
        hasMore: true,
        nextBefore: "2026-12-15T09:05:00.000Z|msg-55",
      },
      false,
    );
    expect(afterFullReload).toEqual({
      tenantId: "tenant-a",
      conversationId: "19:conv-1@unq.gbl.spaces",
      hasMore: true,
      nextBefore: "2026-12-15T09:05:00.000Z|msg-55",
      loadedOlderPages: false,
    });
  });

  it("prunes sending and uncertain pending overlays on clientMessageId match while preserving failed ones", () => {
    const pending = [
      { clientMessageId: "cid-sending", status: "sending" as const },
      { clientMessageId: "cid-uncertain", status: "uncertain" as const },
      { clientMessageId: "cid-failed", status: "failed" as const },
      { clientMessageId: "cid-unmatched", status: "uncertain" as const },
    ];
    const confirmed: ReadonlyArray<Pick<Message, "clientMessageId">> = [
      { clientMessageId: "cid-sending" },
      { clientMessageId: "cid-uncertain" },
      { clientMessageId: "cid-failed" },
      { clientMessageId: null },
      { clientMessageId: undefined },
    ];

    const pruned = pruneConfirmedPendingMessages(pending, confirmed);
    expect(pruned).toEqual([
      { clientMessageId: "cid-failed", status: "failed" },
      { clientMessageId: "cid-unmatched", status: "uncertain" },
    ]);

    expect(pruneConfirmedPendingMessages(pruned, [{ clientMessageId: "other" }])).toBe(pruned);
  });

  it("patches single triage fields without clobbering concurrent changes", () => {
    const initial = [makeConversation({ favorite: false, saved: false })];
    const afterFavOptimistic = patchConversation(initial, "tenant-a", "19:conv-1@unq.gbl.spaces", {
      favorite: true,
    });
    const afterSavedSucceeded = patchConversation(
      afterFavOptimistic,
      "tenant-a",
      "19:conv-1@unq.gbl.spaces",
      { saved: true },
    );
    const afterFavRollback = patchConversation(
      afterSavedSucceeded,
      "tenant-a",
      "19:conv-1@unq.gbl.spaces",
      { favorite: false },
    );

    expect(afterFavRollback[0]?.favorite).toBe(false);
    expect(afterFavRollback[0]?.saved).toBe(true);
  });

  it("keeps conversation preview monotonic when an older overlapping send confirms late", () => {
    const emptyConv = makeConversation({
      lastMessageText: "",
      lastMessageAt: null,
      lastMessageFrom: null,
    });
    const afterFirst = applyConfirmedSendPreview(emptyConv, {
      plainText: "First",
      createdAt: "2026-12-15T10:00:00.000Z",
      fromDisplayName: "Dirk",
    });
    expect(afterFirst.lastMessageText).toBe("First");
    expect(afterFirst.lastMessageAt).toBe("2026-12-15T10:00:00.000Z");
    expect(afterFirst.lastMessageFrom).toBe("Dirk");
    expect(afterFirst.isUnread).toBe(false);
    expect(afterFirst.unreadCount).toBe(0);

    const afterSecond = applyConfirmedSendPreview(afterFirst, {
      plainText: "Newer message",
      createdAt: "2026-12-15T10:00:05.000Z",
      fromDisplayName: "Dirk",
    });
    expect(afterSecond.lastMessageText).toBe("Newer message");
    expect(afterSecond.lastMessageAt).toBe("2026-12-15T10:00:05.000Z");

    const afterLateOlder = applyConfirmedSendPreview(afterSecond, {
      plainText: "Stale earlier send",
      createdAt: "2026-12-15T10:00:02.000Z",
      fromDisplayName: "Dirk",
    });
    expect(afterLateOlder.lastMessageText).toBe("Newer message");
    expect(afterLateOlder.lastMessageAt).toBe("2026-12-15T10:00:05.000Z");
    expect(afterLateOlder.lastMessageFrom).toBe("Dirk");
    expect(afterLateOlder.isUnread).toBe(false);
    expect(afterLateOlder.unreadCount).toBe(0);
  });
});
