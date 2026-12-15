// @effect-diagnostics globalDate:off -- Unit tests for real-time event application into CacheDb.
import { describe, expect, it } from "vite-plus/test";

import { openCacheDb } from "../store/CacheDb.ts";
import { applyRealtimeEvent } from "./realtimeEventApplier.ts";

describe("applyRealtimeEvent", () => {
  it("persists remote messages, suppresses self notifications, tracks mentions/reactions, and updates read receipts", () => {
    const db = openCacheDb(":memory:");
    const tenantId = "tenant-acme";
    const selfMri = "8:orgid:self";
    const mayaMri = "8:orgid:maya";
    const convId = "19:maya_dirk@unq.gbl.spaces";

    try {
      db.upsertConversations([
        {
          id: convId,
          tenantId,
          kind: "dm",
          title: "Maya Lin",
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: "Older message",
          lastMessageAt: "2026-12-15T10:00:00.000Z",
          lastMessageFrom: "Maya Lin",
          unreadCount: 0,
          isUnread: false,
          favorite: false,
          muted: false,
          saved: false,
          snoozedUntil: null,
          memberCount: 2,
          members: [
            { mri: selfMri, displayName: "Dirk Beukes", email: "dirk@acme.dev", role: "Admin" },
            { mri: mayaMri, displayName: "Maya Lin", email: "maya@acme.dev", role: "Admin" },
          ],
          otherMri: mayaMri,
          consumptionHorizon: null,
        },
      ]);

      const remoteRes = applyRealtimeEvent({
        db,
        tenantId,
        selfMri,
        nowMs: Date.parse("2026-12-15T10:05:00.000Z"),
        event: {
          _tag: "NewMessage",
          conversationId: convId,
          message: {
            id: "msg-remote-1",
            conversationId: convId,
            tenantId,
            rootMessageId: null,
            subject: null,
            fromMri: mayaMri,
            fromDisplayName: "Maya Lin",
            contentHtml: "<p>@Dirk ready for launch?</p>",
            plainText: "@Dirk ready for launch?",
            messageType: "RichText/Html",
            createdAt: "2026-12-15T10:05:00.000Z",
            editedAt: null,
            deleted: false,
            isSelf: false,
            pinned: false,
            bookmarked: false,
            reactions: [],
            attachments: [],
            cards: [],
            quote: null,
            mentions: [{ mri: selfMri, displayName: "Dirk Beukes" }],
            replyCount: 0,
            readByCount: 0,
          },
        },
      });

      const msgChange = remoteRes.changes.find((c) => c._tag === "MessagesUpdated");
      expect(msgChange?._tag).toBe("MessagesUpdated");
      if (msgChange?._tag === "MessagesUpdated") {
        expect(msgChange.incoming).toEqual({
          messageId: "msg-remote-1",
          rootMessageId: null,
          fromDisplayName: "Maya Lin",
          preview: "@Dirk ready for launch?",
          isSelf: false,
          mentionsSelf: true,
        });
      }
      expect(remoteRes.changes.some((c) => c._tag === "ActivityUpdated")).toBe(true);
      expect(db.getConversation(tenantId, convId)?.unreadCount).toBe(1);
      expect(db.listActivity({ tenantId, unreadOnly: true })).toHaveLength(1);

      applyRealtimeEvent({
        db,
        tenantId,
        selfMri,
        nowMs: Date.parse("2026-12-15T10:05:00.500Z"),
        event: {
          _tag: "ActivityNotification",
          item: {
            id: "mention:19:maya_dirk@unq.gbl.spaces:msg-remote-1",
            tenantId,
            kind: "mention",
            conversationId: convId,
            conversationTitle: "Maya Lin",
            messageId: "msg-remote-1",
            actorName: "Maya Lin",
            preview: "@Dirk ready for launch?",
            createdAt: "2026-12-15T10:05:00.000Z",
            isUnread: true,
          },
        },
      });
      expect(db.listActivity({ tenantId, unreadOnly: true })).toHaveLength(1);

      const dupRes = applyRealtimeEvent({
        db,
        tenantId,
        selfMri,
        nowMs: Date.parse("2026-12-15T10:05:01.000Z"),
        event: {
          _tag: "NewMessage",
          conversationId: convId,
          message: {
            id: "msg-remote-1",
            conversationId: convId,
            tenantId,
            rootMessageId: null,
            subject: null,
            fromMri: mayaMri,
            fromDisplayName: "Maya Lin",
            contentHtml: "<p>@Dirk ready for launch?</p>",
            plainText: "@Dirk ready for launch?",
            messageType: "RichText/Html",
            createdAt: "2026-12-15T10:05:00.000Z",
            editedAt: null,
            deleted: false,
            isSelf: false,
            pinned: false,
            bookmarked: false,
            reactions: [],
            attachments: [],
            cards: [],
            quote: null,
            mentions: [{ mri: selfMri, displayName: "Dirk Beukes" }],
            replyCount: 0,
            readByCount: 0,
          },
        },
      });
      const dupMsgChange = dupRes.changes.find((c) => c._tag === "MessagesUpdated");
      if (dupMsgChange?._tag === "MessagesUpdated") {
        expect(dupMsgChange.incoming).toBeUndefined();
      }

      const selfMsg = {
        id: "msg-self-1",
        conversationId: convId,
        tenantId,
        rootMessageId: null,
        subject: null,
        fromMri: selfMri,
        fromDisplayName: "Dirk Beukes",
        contentHtml: "<p>Shipping now</p>",
        plainText: "Shipping now",
        messageType: "RichText/Html",
        createdAt: "2026-12-15T10:06:00.000Z",
        editedAt: null,
        deleted: false,
        isSelf: true,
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
      const selfRes = applyRealtimeEvent({
        db,
        tenantId,
        selfMri,
        nowMs: Date.parse("2026-12-15T10:06:00.000Z"),
        event: {
          _tag: "NewMessage",
          conversationId: convId,
          message: selfMsg,
        },
      });
      const selfMsgChange = selfRes.changes.find((c) => c._tag === "MessagesUpdated");
      if (selfMsgChange?._tag === "MessagesUpdated") {
        expect(selfMsgChange.incoming?.isSelf).toBe(true);
      }

      const reactionRes = applyRealtimeEvent({
        db,
        tenantId,
        selfMri,
        nowMs: Date.parse("2026-12-15T10:06:30.000Z"),
        event: {
          _tag: "MessageUpdated",
          conversationId: convId,
          message: {
            ...selfMsg,
            reactions: [{ key: "heart", count: 1, userMris: [mayaMri], selfReacted: false }],
          },
        },
      });
      expect(reactionRes.changes.some((c) => c._tag === "ActivityUpdated")).toBe(true);
      expect(db.listActivity({ tenantId, unreadOnly: true })).toHaveLength(2);

      const receiptRes = applyRealtimeEvent({
        db,
        tenantId,
        selfMri,
        nowMs: Date.parse("2026-12-15T10:07:00.000Z"),
        event: {
          _tag: "ReadReceipt",
          conversationId: convId,
          receipts: [{ userMri: mayaMri, readUpToMs: Date.parse("2026-12-15T10:07:00.000Z") }],
          selfHorizon: `${Date.parse("2026-12-15T10:07:00.000Z")};${Date.parse("2026-12-15T10:07:00.000Z")};0`,
        },
      });
      expect(receiptRes.changes.some((c) => c._tag === "MessagesUpdated")).toBe(true);
      expect(db.getMessage(tenantId, convId, "msg-self-1")?.readByCount).toBe(2);
      expect(db.getConversation(tenantId, convId)?.isUnread).toBe(false);
      expect(db.listActivity({ tenantId, unreadOnly: true })).toHaveLength(0);

      const typingRes = applyRealtimeEvent({
        db,
        tenantId,
        selfMri,
        nowMs: Date.parse("2026-12-15T10:08:00.000Z"),
        event: {
          _tag: "Typing",
          conversationId: convId,
          userMri: mayaMri,
          displayName: "",
          isTyping: true,
        },
      });
      expect(typingRes.changes[0]).toMatchObject({
        _tag: "TypingIndicator",
        conversationId: convId,
        userMri: mayaMri,
        displayName: "Maya Lin",
        isTyping: true,
      });
    } finally {
      db.close();
    }
  });
});
