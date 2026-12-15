import { describe, expect, it } from "vite-plus/test";

import { openCacheDb } from "./CacheDb.ts";

describe("CacheDb", () => {
  it("stores conversations, indexes messages with FTS5, and removes deleted messages from search", () => {
    const db = openCacheDb(":memory:");
    try {
      db.upsertConversations([
        {
          id: "19:conv-1@unq.gbl.spaces",
          tenantId: "tenant-a",
          kind: "dm",
          title: "Maya Lin",
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: "SQLite FTS5 indexing is blazing fast",
          lastMessageAt: "2026-12-15T10:00:00.000Z",
          lastMessageFrom: "Maya Lin",
          unreadCount: 1,
          isUnread: true,
          favorite: true,
          muted: false,
          saved: true,
          snoozedUntil: null,
          memberCount: 2,
          members: [],
          otherMri: "8:orgid:maya",
          consumptionHorizon: null,
        },
      ]);

      db.upsertMessages([
        {
          id: "msg-1",
          conversationId: "19:conv-1@unq.gbl.spaces",
          tenantId: "tenant-a",
          rootMessageId: null,
          fromMri: "8:orgid:maya",
          fromDisplayName: "Maya Lin",
          contentHtml: "<p>SQLite FTS5 indexing is blazing fast</p>",
          plainText: "SQLite FTS5 indexing is blazing fast",
          messageType: "RichText/Html",
          createdAt: "2026-12-15T10:00:00.000Z",
          editedAt: null,
          deleted: false,
          isSelf: false,
          reactions: [],
          attachments: [],
          quote: null,
          mentions: [],
          replyCount: 0,
          readByCount: 1,
        },
      ]);

      const hits = db.searchMessages({ tenantId: "tenant-a", query: "blazing" });
      expect(hits).toHaveLength(1);
      expect(hits[0]?.messageId).toBe("msg-1");
      expect(hits[0]?.conversationTitle).toBe("Maya Lin");

      db.markMessageDeleted("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1");
      const afterDelete = db.searchMessages({ tenantId: "tenant-a", query: "blazing" });
      expect(afterDelete).toHaveLength(0);

      const counts = db.getCounts(
        "tenant-a",
        "2026-12-15T12:00:00.000Z",
        "2026-12-15T00:00:00.000Z",
        "2026-12-15T23:59:59.000Z",
      );
      expect(counts.unreadChats).toBe(1);
      expect(counts.savedCount).toBe(1);

      db.setConversationSaved("tenant-a", "19:conv-1@unq.gbl.spaces", true);
      db.setConversationSnoozed("tenant-a", "19:conv-1@unq.gbl.spaces", "2099-01-01T00:00:00.000Z");
      db.upsertConversations([
        {
          id: "19:conv-1@unq.gbl.spaces",
          tenantId: "tenant-a",
          kind: "dm",
          title: "Maya Lin",
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: "Remote sync refreshed text",
          lastMessageAt: "2026-12-15T11:00:00.000Z",
          lastMessageFrom: "Maya Lin",
          unreadCount: 0,
          isUnread: false,
          favorite: true,
          muted: false,
          saved: false,
          snoozedUntil: null,
          memberCount: 2,
          members: [],
          otherMri: "8:orgid:maya",
          consumptionHorizon: null,
        },
      ]);
      const preserved = db.getConversation("tenant-a", "19:conv-1@unq.gbl.spaces");
      expect(preserved?.saved).toBe(true);
      expect(preserved?.snoozedUntil).toBe("2099-01-01T00:00:00.000Z");
      expect(preserved?.lastMessageText).toBe("Remote sync refreshed text");
    } finally {
      db.close();
    }
  });
});
