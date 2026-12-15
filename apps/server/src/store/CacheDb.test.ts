// @effect-diagnostics nodeBuiltinImport:off -- Uses temporary SQLite files to verify migrations and FTS5 rowid alignment.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vite-plus/test";

import type { Message } from "@teamdust/contracts";

import { openCacheDb } from "./CacheDb.ts";

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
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
    ...overrides,
  };
}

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
          subject: "Release Plan",
          fromMri: "8:orgid:maya",
          fromDisplayName: "Maya Lin",
          contentHtml: "<p>SQLite FTS5 indexing is blazing fast</p>",
          plainText: "SQLite FTS5 indexing is blazing fast",
          messageType: "RichText/Html",
          createdAt: "2026-12-15T10:00:00.000Z",
          editedAt: null,
          deleted: false,
          isSelf: false,
          pinned: false,
          bookmarked: false,
          reactions: [],
          attachments: [],
          cards: [],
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

      db.setMessagePinned("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1", true);
      db.setMessageBookmarked("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1", true);
      expect(db.getMessage("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1")?.pinned).toBe(true);
      expect(db.listBookmarkedMessages("tenant-a")).toHaveLength(1);

      db.markMessageDeleted("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1");
      const afterDelete = db.searchMessages({ tenantId: "tenant-a", query: "blazing" });
      expect(afterDelete).toHaveLength(0);
      expect(db.listBookmarkedMessages("tenant-a")).toHaveLength(0);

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

      db.upsertCalendarEvents([
        {
          id: "evt-1",
          tenantId: "tenant-b",
          subject: "Sync",
          organizerName: "Elena Vance",
          organizerEmail: "elena@stoff.dev",
          startAt: "2026-12-15T12:00:00.000Z",
          endAt: "2026-12-15T12:30:00.000Z",
          isAllDay: false,
          location: null,
          joinUrl: null,
          conversationId: null,
          responseStatus: "accepted",
          isOnlineMeeting: true,
          attendees: [],
        },
      ]);

      expect(db.findConversationTenants("19:conv-1@unq.gbl.spaces")).toEqual(["tenant-a"]);
      expect(db.findConversationTenants("19:missing@unq.gbl.spaces")).toEqual([]);
      expect(db.findCalendarEventTenants("evt-1")).toEqual(["tenant-b"]);
      expect(db.findCalendarEventTenants("evt-missing")).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("paginates older messages with composite cursors and preserves monotonic read receipts", () => {
    const db = openCacheDb(":memory:");
    try {
      const convId = "19:history@unq.gbl.spaces";
      const messages = Array.from({ length: 115 }, (_, index) => {
        const num = index + 1;
        const minute = Math.floor(index / 2);
        const hour = String(Math.floor(minute / 60)).padStart(2, "0");
        const min = String(minute % 60).padStart(2, "0");
        return {
          id: `msg-${String(num).padStart(3, "0")}`,
          conversationId: convId,
          tenantId: "tenant-a",
          rootMessageId: null,
          fromMri: num % 2 === 0 ? "8:orgid:self" : "8:orgid:maya",
          fromDisplayName: num % 2 === 0 ? "Dirk" : "Maya",
          contentHtml: `<p>Message ${num}</p>`,
          plainText: `Message ${num}`,
          messageType: "RichText/Html",
          createdAt: `2026-12-15T${hour}:${min}:00.000Z`,
          editedAt: null,
          deleted: false,
          isSelf: num % 2 === 0,
          subject: null,
          pinned: false,
          bookmarked: false,
          reactions: [],
          attachments: [],
          cards: [],
          quote: null,
          mentions: [],
          replyCount: 0,
          readByCount: num % 2 === 0 ? 1 : 0,
        };
      });
      db.upsertMessages(messages);

      const seenIds = new Set<string>();
      let cursor: string | undefined;
      let pages = 0;
      for (;;) {
        const page = db.listMessagesPage({
          tenantId: "tenant-a",
          conversationId: convId,
          before: cursor,
          limit: 40,
        });
        pages += 1;
        for (const msg of page.messages) {
          expect(seenIds.has(msg.id)).toBe(false);
          seenIds.add(msg.id);
        }
        if (!page.hasMoreInCache || page.nextBefore === null) break;
        cursor = page.nextBefore;
      }
      expect(pages).toBe(3);
      expect(seenIds.size).toBe(115);

      db.upsertProfiles("tenant-a", [
        {
          mri: "8:orgid:maya",
          displayName: "Maya Lin",
          email: "maya@acme.dev",
          jobTitle: null,
          department: null,
          companyName: null,
          tenantName: null,
          location: null,
          avatarUrl: null,
        },
      ]);
      const changed = db.upsertReadReceipts("tenant-a", convId, [
        {
          userMri: "8:orgid:maya",
          readUpToMs: Date.parse("2026-12-15T05:00:00.000Z"),
          readAtMs: Date.parse("2026-12-15T05:03:00.000Z"),
        },
        { userMri: "8:orgid:tomas", readUpToMs: Date.parse("2026-12-15T04:00:00.000Z") },
      ]);
      expect(changed).toBe(true);
      expect(db.getMessage("tenant-a", convId, "msg-114")?.readByCount).toBe(3);
      expect(db.listReadReceipts("tenant-a", convId)).toEqual([
        {
          userMri: "8:orgid:maya",
          displayName: "Maya Lin",
          readUpToMs: Date.parse("2026-12-15T05:00:00.000Z"),
          readAtMs: Date.parse("2026-12-15T05:03:00.000Z"),
        },
        {
          userMri: "8:orgid:tomas",
          displayName: "Teammate",
          readUpToMs: Date.parse("2026-12-15T04:00:00.000Z"),
          readAtMs: null,
        },
      ]);

      expect(
        db.upsertReadReceipts("tenant-a", convId, [
          {
            userMri: "8:orgid:tomas",
            readUpToMs: Date.parse("2026-12-15T04:00:00.000Z"),
            readAtMs: Date.parse("2026-12-15T05:05:00.000Z"),
          },
        ]),
      ).toBe(true);
      expect(
        db.upsertReadReceipts("tenant-a", convId, [
          {
            userMri: "8:orgid:tomas",
            readUpToMs: Date.parse("2026-12-15T04:00:00.000Z"),
            readAtMs: Date.parse("2026-12-15T05:05:00.000Z"),
          },
        ]),
      ).toBe(false);

      db.upsertMessages([{ ...messages[113]!, readByCount: 0 }]);
      expect(db.getMessage("tenant-a", convId, "msg-114")?.readByCount).toBe(3);

      db.setConversationHistory("tenant-a", convId, {
        backwardLink: "https://emea.ng.msg.teams.microsoft.com/v1/next",
        exhausted: false,
        syncedUpToAt: "2026-12-15T00:57:00.000Z",
        gapBackwardLink: null,
        gapStopAt: null,
        gapCursorAt: null,
      });
      expect(db.getConversationHistory("tenant-a", convId)).toEqual({
        backwardLink: "https://emea.ng.msg.teams.microsoft.com/v1/next",
        exhausted: false,
        syncedUpToAt: "2026-12-15T00:57:00.000Z",
        gapBackwardLink: null,
        gapStopAt: null,
        gapCursorAt: null,
      });

      db.setConversationHistory("tenant-a", convId, {
        backwardLink: null,
        exhausted: true,
        syncedUpToAt: "2026-12-15T00:57:00.000Z",
        gapBackwardLink: "https://emea.ng.msg.teams.microsoft.com/v1/gap-page-3",
        gapStopAt: "2026-12-15T00:10:00.000Z",
        gapCursorAt: "2026-12-15T00:40:00.000Z",
      });
      expect(db.getConversationHistory("tenant-a", convId)).toEqual({
        backwardLink: null,
        exhausted: true,
        syncedUpToAt: "2026-12-15T00:57:00.000Z",
        gapBackwardLink: "https://emea.ng.msg.teams.microsoft.com/v1/gap-page-3",
        gapStopAt: "2026-12-15T00:10:00.000Z",
        gapCursorAt: "2026-12-15T00:40:00.000Z",
      });

      const boundedPage = db.listMessagesPage({
        tenantId: "tenant-a",
        conversationId: convId,
        minCreatedAt: "2026-12-15T00:50:00.000Z",
        limit: 50,
      });
      expect(boundedPage.messages.every((m) => m.createdAt >= "2026-12-15T00:50:00.000Z")).toBe(
        true,
      );
      expect(boundedPage.messages.some((m) => m.createdAt === "2026-12-15T00:50:00.000Z")).toBe(
        true,
      );
      expect(boundedPage.hasMoreInCache).toBe(false);

      db.upsertConversations([
        {
          id: "19:snooze-expired@unq.gbl.spaces",
          tenantId: "tenant-a",
          kind: "dm",
          title: "Expired Snooze",
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: "Ping later",
          lastMessageAt: "2026-12-15T06:00:00.000Z",
          lastMessageFrom: "Maya",
          unreadCount: 0,
          isUnread: false,
          favorite: false,
          muted: false,
          saved: false,
          snoozedUntil: "2026-12-15T09:00:00+02:00",
          memberCount: 2,
          members: [],
          otherMri: "8:orgid:maya",
          consumptionHorizon: null,
        },
        {
          id: "19:snooze-offset-future@unq.gbl.spaces",
          tenantId: "tenant-a",
          kind: "dm",
          title: "Offset Future Snooze",
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: "Later today",
          lastMessageAt: "2026-12-15T06:00:00.000Z",
          lastMessageFrom: "Priya",
          unreadCount: 0,
          isUnread: false,
          favorite: false,
          muted: false,
          saved: false,
          snoozedUntil: "2026-12-15T06:00:00-02:00",
          memberCount: 2,
          members: [],
          otherMri: "8:orgid:priya",
          consumptionHorizon: null,
        },
        {
          id: "19:snooze-future@unq.gbl.spaces",
          tenantId: "tenant-a",
          kind: "dm",
          title: "Future Snooze",
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: "Tomorrow",
          lastMessageAt: "2026-12-15T09:00:00.000Z",
          lastMessageFrom: "Liam",
          unreadCount: 0,
          isUnread: false,
          favorite: false,
          muted: false,
          saved: false,
          snoozedUntil: "2099-01-01T00:00:00.000Z",
          memberCount: 2,
          members: [],
          otherMri: "8:orgid:liam",
          consumptionHorizon: null,
        },
      ]);
      const woken = db.wakeExpiredSnoozes("tenant-a", "2026-12-15T07:05:00.000Z");
      expect(woken.map((c) => c.id)).toEqual(["19:snooze-expired@unq.gbl.spaces"]);
      const wokenRow = db.getConversation("tenant-a", "19:snooze-expired@unq.gbl.spaces");
      expect(wokenRow?.snoozedUntil).toBeNull();
      expect(wokenRow?.isUnread).toBe(true);
      expect(
        db.getConversation("tenant-a", "19:snooze-offset-future@unq.gbl.spaces")?.snoozedUntil,
      ).toBe("2026-12-15T08:00:00.000Z");
      expect(db.getConversation("tenant-a", "19:snooze-future@unq.gbl.spaces")?.snoozedUntil).toBe(
        "2099-01-01T00:00:00.000Z",
      );

      db.upsertConversations([
        {
          ...wokenRow!,
          isUnread: false,
          unreadCount: 0,
          lastMessageText: "Synced from Teams",
        },
      ]);
      const afterRemoteSync = db.getConversation("tenant-a", "19:snooze-expired@unq.gbl.spaces");
      expect(afterRemoteSync?.isUnread).toBe(true);
      expect(afterRemoteSync?.unreadCount).toBe(1);
      expect(afterRemoteSync?.lastMessageText).toBe("Synced from Teams");

      db.clearConversationSnoozeWoken("tenant-a", "19:snooze-expired@unq.gbl.spaces");
      db.upsertConversations([
        {
          ...afterRemoteSync!,
          isUnread: false,
          unreadCount: 0,
        },
      ]);
      const afterExplicitRead = db.getConversation("tenant-a", "19:snooze-expired@unq.gbl.spaces");
      expect(afterExplicitRead?.isUnread).toBe(false);
      expect(afterExplicitRead?.unreadCount).toBe(0);
    } finally {
      db.close();
    }
  });

  it("rebuilds legacy FTS5 index aligned with messages.rowid on upgrade to user_version 2", () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-cachedb-mig-"));
    const dbPath = NodePath.join(tmpDir, "cache.db");
    try {
      const seeded = openCacheDb(dbPath);
      seeded.upsertMessages([
        makeMessage({
          id: "msg-legacy",
          conversationId: "19:legacy@unq.gbl.spaces",
          subject: "Migration",
          contentHtml: "<p>Legacy searchable content</p>",
          plainText: "Legacy searchable content",
        }),
      ]);
      seeded.close();

      const raw = new DatabaseSync(dbPath);
      raw.exec("DELETE FROM messages_fts");
      raw.exec(
        "INSERT INTO messages_fts (rowid, message_id, conversation_id, tenant_id, from_display_name, plain_text) VALUES (9999, 'msg-legacy', '19:legacy@unq.gbl.spaces', 'tenant-a', 'Maya Lin', 'Legacy searchable content')",
      );
      raw.exec("PRAGMA user_version = 0");
      raw.close();

      const migrated = openCacheDb(dbPath);
      try {
        const hits = migrated.searchMessages({ tenantId: "tenant-a", query: "searchable" });
        expect(hits).toHaveLength(1);
        expect(hits[0]?.messageId).toBe("msg-legacy");

        migrated.markMessageDeleted("tenant-a", "19:legacy@unq.gbl.spaces", "msg-legacy");
        expect(migrated.searchMessages({ tenantId: "tenant-a", query: "searchable" })).toHaveLength(
          0,
        );
      } finally {
        migrated.close();
      }
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks cross-tenant search hits even when an FTS rowid points at another tenant's message", () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-cachedb-tenant-"));
    const dbPath = NodePath.join(tmpDir, "cache.db");
    try {
      const seeded = openCacheDb(dbPath);
      seeded.upsertMessages([
        {
          id: "msg-tenant-b",
          conversationId: "19:secret@unq.gbl.spaces",
          tenantId: "tenant-b",
          rootMessageId: null,
          subject: null,
          fromMri: "8:orgid:elena",
          fromDisplayName: "Elena Vance",
          contentHtml: "<p>Confidential tenant-b secret</p>",
          plainText: "Confidential tenant-b secret",
          messageType: "RichText/Html",
          createdAt: "2026-12-15T10:00:00.000Z",
          editedAt: null,
          deleted: false,
          isSelf: false,
          pinned: false,
          bookmarked: false,
          reactions: [],
          attachments: [],
          cards: [],
          quote: null,
          mentions: [],
          replyCount: 0,
          readByCount: 1,
        },
      ]);
      seeded.close();

      const raw = new DatabaseSync(dbPath);
      const row = raw
        .prepare("SELECT rowid FROM messages WHERE tenant_id = 'tenant-b' AND id = 'msg-tenant-b'")
        .get() as { rowid: number | bigint };
      raw.exec("DELETE FROM messages_fts");
      raw
        .prepare(
          "INSERT INTO messages_fts (rowid, message_id, conversation_id, tenant_id, from_display_name, plain_text) VALUES (?, 'msg-tenant-b', '19:secret@unq.gbl.spaces', 'tenant-a', 'Elena Vance', 'Confidential tenant-b secret')",
        )
        .run(row.rowid);
      raw.close();

      const reopened = openCacheDb(dbPath);
      try {
        expect(
          reopened.searchMessages({ tenantId: "tenant-a", query: "Confidential" }),
        ).toHaveLength(0);
      } finally {
        reopened.close();
      }
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("diffs message content on upsert and keeps FTS5 rowids aligned with messages", () => {
    const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-cachedb-"));
    const dbPath = NodePath.join(tempDir, "cache.db");
    const db = openCacheDb(dbPath);
    try {
      const msg = makeMessage();
      expect(db.upsertMessages([msg])).toEqual({ changed: true, changedCount: 1 });
      expect(db.upsertMessages([msg])).toEqual({ changed: false, changedCount: 0 });

      const rawDb = new DatabaseSync(dbPath, { readOnly: true });
      let initialRowId: number;
      try {
        const msgRow = rawDb
          .prepare(
            "SELECT rowid FROM messages WHERE tenant_id = ? AND conversation_id = ? AND id = ?",
          )
          .get("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1") as { rowid: number } | undefined;
        const ftsRow = rawDb
          .prepare(
            "SELECT rowid FROM messages_fts WHERE tenant_id = ? AND conversation_id = ? AND message_id = ?",
          )
          .get("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1") as { rowid: number } | undefined;
        expect(msgRow).toBeDefined();
        expect(ftsRow?.rowid).toBe(msgRow!.rowid);
        initialRowId = msgRow!.rowid;
      } finally {
        rawDb.close();
      }

      const reactionUpdated = makeMessage({
        reactions: [{ key: "like", count: 1, userMris: ["8:orgid:dirk"], selfReacted: true }],
      });
      expect(db.upsertMessages([reactionUpdated])).toEqual({ changed: true, changedCount: 1 });
      expect(db.upsertMessages([reactionUpdated])).toEqual({ changed: false, changedCount: 0 });

      const rawDbAfterReaction = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const ftsRow = rawDbAfterReaction
          .prepare(
            "SELECT rowid FROM messages_fts WHERE tenant_id = ? AND conversation_id = ? AND message_id = ?",
          )
          .get("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1") as { rowid: number } | undefined;
        expect(ftsRow?.rowid).toBe(initialRowId);
      } finally {
        rawDbAfterReaction.close();
      }

      const edited = makeMessage({
        contentHtml: "<p>Quantum lattice cache updated</p>",
        plainText: "Quantum lattice cache updated",
        editedAt: "2026-12-15T10:05:00.000Z",
      });
      expect(db.upsertMessages([edited])).toEqual({ changed: true, changedCount: 1 });
      expect(db.searchMessages({ tenantId: "tenant-a", query: "blazing" })).toHaveLength(0);
      expect(db.searchMessages({ tenantId: "tenant-a", query: "Quantum" })).toHaveLength(1);

      db.markMessageDeleted("tenant-a", "19:conv-1@unq.gbl.spaces", "msg-1");
      expect(db.searchMessages({ tenantId: "tenant-a", query: "Quantum" })).toHaveLength(0);

      const rawDbAfterDelete = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const countRow = rawDbAfterDelete
          .prepare("SELECT COUNT(*) AS count FROM messages_fts")
          .get() as { count: number };
        expect(countRow.count).toBe(0);
      } finally {
        rawDbAfterDelete.close();
      }
    } finally {
      db.close();
      NodeFS.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("persists messages_synced_at and migrates legacy databases without messages_synced_at or aligned FTS5", () => {
    const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-migrate-"));
    const dbPath = NodePath.join(tempDir, "legacy.db");

    const legacy = new DatabaseSync(dbPath);
    try {
      legacy.exec(`
        CREATE TABLE conversations (
          id TEXT NOT NULL,
          tenant_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          team_id TEXT,
          team_name TEXT,
          channel_name TEXT,
          last_message_text TEXT NOT NULL DEFAULT '',
          last_message_at TEXT,
          last_message_from TEXT,
          unread_count INTEGER NOT NULL DEFAULT 0,
          is_unread INTEGER NOT NULL DEFAULT 0,
          favorite INTEGER NOT NULL DEFAULT 0,
          muted INTEGER NOT NULL DEFAULT 0,
          saved INTEGER NOT NULL DEFAULT 0,
          snoozed_until TEXT,
          member_count INTEGER NOT NULL DEFAULT 0,
          members_json TEXT NOT NULL DEFAULT '[]',
          other_mri TEXT,
          consumption_horizon TEXT,
          PRIMARY KEY (tenant_id, id)
        );
        CREATE TABLE messages (
          id TEXT NOT NULL,
          conversation_id TEXT NOT NULL,
          tenant_id TEXT NOT NULL,
          root_message_id TEXT,
          from_mri TEXT NOT NULL,
          from_display_name TEXT NOT NULL,
          content_html TEXT NOT NULL,
          plain_text TEXT NOT NULL,
          message_type TEXT NOT NULL,
          created_at TEXT NOT NULL,
          edited_at TEXT,
          deleted INTEGER NOT NULL DEFAULT 0,
          is_self INTEGER NOT NULL DEFAULT 0,
          reactions_json TEXT NOT NULL DEFAULT '[]',
          attachments_json TEXT NOT NULL DEFAULT '[]',
          quote_json TEXT,
          mentions_json TEXT NOT NULL DEFAULT '[]',
          reply_count INTEGER NOT NULL DEFAULT 0,
          read_by_count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (tenant_id, conversation_id, id)
        );
        CREATE VIRTUAL TABLE messages_fts USING fts5(
          message_id UNINDEXED,
          conversation_id UNINDEXED,
          tenant_id UNINDEXED,
          from_display_name,
          plain_text,
          tokenize = 'unicode61'
        );
      `);
      legacy
        .prepare(`INSERT INTO conversations (id, tenant_id, kind, title) VALUES (?, ?, ?, ?)`)
        .run("19:conv-legacy@unq.gbl.spaces", "tenant-a", "dm", "Legacy Chat");
      legacy
        .prepare(
          `INSERT INTO messages (
            id, conversation_id, tenant_id, from_mri, from_display_name,
            content_html, plain_text, message_type, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "m-legacy-1",
          "19:conv-legacy@unq.gbl.spaces",
          "tenant-a",
          "8:orgid:maya",
          "Maya Lin",
          "<p>Migrated search token</p>",
          "Migrated search token",
          "RichText/Html",
          "2026-12-15T09:00:00.000Z",
        );
    } finally {
      legacy.close();
    }

    const migrated = openCacheDb(dbPath);
    try {
      expect(
        migrated.getConversationMessagesSyncedAt("tenant-a", "19:conv-legacy@unq.gbl.spaces"),
      ).toBeNull();
      migrated.markConversationMessagesSynced(
        "tenant-a",
        "19:conv-legacy@unq.gbl.spaces",
        "2026-12-15T12:00:00.000Z",
      );
      expect(
        migrated.getConversationMessagesSyncedAt("tenant-a", "19:conv-legacy@unq.gbl.spaces"),
      ).toBe("2026-12-15T12:00:00.000Z");

      migrated.upsertConversations([
        {
          id: "19:conv-legacy@unq.gbl.spaces",
          tenantId: "tenant-a",
          kind: "dm",
          title: "Legacy Chat Updated",
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: "Updated",
          lastMessageAt: "2026-12-15T12:05:00.000Z",
          lastMessageFrom: "Maya Lin",
          unreadCount: 0,
          isUnread: false,
          favorite: false,
          muted: false,
          saved: false,
          snoozedUntil: null,
          memberCount: 2,
          members: [],
          otherMri: null,
          consumptionHorizon: null,
        },
      ]);
      expect(
        migrated.getConversationMessagesSyncedAt("tenant-a", "19:conv-legacy@unq.gbl.spaces"),
      ).toBe("2026-12-15T12:00:00.000Z");

      const hits = migrated.searchMessages({ tenantId: "tenant-a", query: "Migrated" });
      expect(hits).toHaveLength(1);
      expect(hits[0]?.messageId).toBe("m-legacy-1");

      migrated.markMessageDeleted("tenant-a", "19:conv-legacy@unq.gbl.spaces", "m-legacy-1");
      expect(migrated.searchMessages({ tenantId: "tenant-a", query: "Migrated" })).toHaveLength(0);

      migrated.upsertMessages([
        makeMessage({
          id: "m-legacy-with-client-id",
          conversationId: "19:conv-legacy@unq.gbl.spaces",
          clientMessageId: "client-uuid-migrated",
        }),
      ]);
      expect(
        migrated.getMessage("tenant-a", "19:conv-legacy@unq.gbl.spaces", "m-legacy-with-client-id")
          ?.clientMessageId,
      ).toBe("client-uuid-migrated");
    } finally {
      migrated.close();
      NodeFS.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("round-trips clientMessageId, diffs it on upsert, and preserves it when omitted on later updates", () => {
    const db = openCacheDb(":memory:");
    try {
      const convId = "19:conv-1@unq.gbl.spaces";
      const withoutClientId = makeMessage({ id: "msg-cid-1", conversationId: convId });
      expect(db.upsertMessages([withoutClientId])).toEqual({ changed: true, changedCount: 1 });
      expect(db.getMessage("tenant-a", convId, "msg-cid-1")?.clientMessageId).toBeNull();

      const withClientId = makeMessage({
        id: "msg-cid-1",
        conversationId: convId,
        clientMessageId: "client-uuid-1",
      });
      expect(db.upsertMessages([withClientId])).toEqual({ changed: true, changedCount: 1 });
      expect(db.upsertMessages([withClientId])).toEqual({ changed: false, changedCount: 0 });
      expect(db.getMessage("tenant-a", convId, "msg-cid-1")?.clientMessageId).toBe("client-uuid-1");

      const page = db.listMessagesPage({ tenantId: "tenant-a", conversationId: convId, limit: 10 });
      expect(page.messages[0]?.clientMessageId).toBe("client-uuid-1");

      expect(db.upsertMessages([withoutClientId])).toEqual({ changed: false, changedCount: 0 });
      expect(db.getMessage("tenant-a", convId, "msg-cid-1")?.clientMessageId).toBe("client-uuid-1");

      const editedWithoutClientId = makeMessage({
        id: "msg-cid-1",
        conversationId: convId,
        plainText: "Edited body",
        contentHtml: "<p>Edited body</p>",
        editedAt: "2026-12-15T10:02:00.000Z",
      });
      expect(db.upsertMessages([editedWithoutClientId])).toEqual({
        changed: true,
        changedCount: 1,
      });
      expect(db.getMessage("tenant-a", convId, "msg-cid-1")?.clientMessageId).toBe("client-uuid-1");
    } finally {
      db.close();
    }
  });
});
