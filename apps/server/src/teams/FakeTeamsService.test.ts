import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vite-plus/test";

import { CacheDb, openCacheDb } from "../store/CacheDb.ts";
import * as FakeTeamsService from "./FakeTeamsService.ts";
import { TeamsService } from "./TeamsService.ts";

function makeTestLayer() {
  const dbLayer = Layer.effect(
    CacheDb,
    Effect.acquireRelease(
      Effect.sync(() => openCacheDb(":memory:")),
      (handle) => Effect.sync(() => handle.close()),
    ),
  );
  return FakeTeamsService.layer.pipe(Layer.provide(dbLayer));
}

describe("FakeTeamsService", () => {
  it("supports full messaging, reactions, edits, deletes, channels, calendar, and search", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const teams = yield* TeamsService;
        const accounts = yield* teams.listAccounts;
        expect(accounts.length).toBe(2);

        const conversations = yield* teams.listConversations({});
        expect(conversations.length).toBeGreaterThanOrEqual(5);

        const dm = conversations.find((c) => c.kind === "dm");
        expect(dm).toBeDefined();
        if (!dm) return;

        const sent = yield* teams.sendMessage({
          conversationId: dm.id,
          content: "Teamdust architecture verification message @Maya Lin",
          subject: "Weekly Sync",
          mentions: [
            { mri: "8:orgid:11111111-1111-1111-1111-111111111111", displayName: "Maya Lin" },
          ],
        });
        expect(sent.plainText).toBe("Teamdust architecture verification message @Maya Lin");
        expect(sent.subject).toBe("Weekly Sync");
        expect(sent.contentHtml).toContain(
          `<span itemtype="http://schema.skype.com/Mention" itemid="0">@Maya Lin</span>`,
        );

        const pinned = yield* teams.pinMessage({
          conversationId: dm.id,
          messageId: sent.id,
          pinned: true,
        });
        expect(pinned.pinned).toBe(true);

        const bookmarked = yield* teams.bookmarkMessage({
          conversationId: dm.id,
          messageId: sent.id,
          bookmarked: true,
        });
        expect(bookmarked.bookmarked).toBe(true);
        const bookmarks = yield* teams.listBookmarkedMessages({});
        expect(bookmarks.some((entry) => entry.message.id === sent.id)).toBe(true);

        const otherConv = conversations.find((c) => c.id !== dm.id);
        if (otherConv) {
          const forwarded = yield* teams.forwardMessage({
            sourceConversationId: dm.id,
            messageId: sent.id,
            targetConversationId: otherConv.id,
            comment: "Sharing with the team",
          });
          expect(forwarded.conversationId).toBe(otherConv.id);
          expect(forwarded.contentHtml).toContain("Sharing with the team");
          expect(forwarded.contentHtml).toContain("Forwarded from");
        }

        const reacted = yield* teams.reactMessage({
          conversationId: dm.id,
          messageId: sent.id,
          reactionKey: "heart",
          action: "add",
        });
        expect(reacted.reactions.some((r) => r.key === "heart" && r.selfReacted)).toBe(true);

        const edited = yield* teams.editMessage({
          conversationId: dm.id,
          messageId: sent.id,
          content: "Teamdust updated verification message",
        });
        expect(edited.plainText).toBe("Teamdust updated verification message");
        expect(edited.editedAt).not.toBeNull();

        const hits = yield* teams.searchMessages({ query: "verification" });
        expect(hits.some((hit) => hit.messageId === sent.id)).toBe(true);

        const deleted = yield* teams.deleteMessage({
          conversationId: dm.id,
          messageId: sent.id,
        });
        expect(deleted.deleted).toBe(true);

        const channelList = yield* teams.listTeams({});
        expect(channelList.length).toBeGreaterThanOrEqual(2);

        const events = yield* teams.listCalendar({});
        expect(events.length).toBeGreaterThanOrEqual(2);
        const firstEvent = events[0];
        if (firstEvent) {
          const rsvped = yield* teams.rsvpMeeting({
            eventId: firstEvent.id,
            action: "tentative",
          });
          expect(rsvped.responseStatus).toBe("tentative");
        }

        const page1 = yield* teams.listMessages({ conversationId: dm.id, limit: 50 });
        expect(page1.messages).toHaveLength(50);
        expect(page1.hasMore).toBe(true);
        expect(page1.nextBefore).not.toBeNull();

        const page2 = yield* teams.listMessages({
          conversationId: dm.id,
          before: page1.nextBefore ?? undefined,
          limit: 50,
        });
        expect(page2.messages).toHaveLength(50);
        expect(page2.hasMore).toBe(true);

        const page3 = yield* teams.listMessages({
          conversationId: dm.id,
          before: page2.nextBefore ?? undefined,
          limit: 50,
        });
        expect(page3.messages.length).toBeGreaterThan(0);
        expect(page3.hasMore).toBe(false);

        const countsBeforeRead = yield* teams.getCounts;
        expect(countsBeforeRead.unreadActivity).toBeGreaterThanOrEqual(1);
        yield* teams.markConversationRead({ conversationId: dm.id, read: true });
        const countsAfterRead = yield* teams.getCounts;
        expect(countsAfterRead.unreadActivity).toBeLessThan(countsBeforeRead.unreadActivity);
      }).pipe(Effect.provide(makeTestLayer())),
    );
  });
});
