import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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

function failureTag(exit: Exit.Exit<unknown, { readonly _tag: string }>): string | null {
  if (Exit.isSuccess(exit)) return null;
  const err = Cause.findErrorOption(exit.cause);
  return Option.isSome(err) ? err.value._tag : null;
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
          tenantId: dm.tenantId,
          conversationId: dm.id,
          content: "Teamdust architecture verification message @Maya Lin",
          subject: "Weekly Sync",
          clientMessageId: "client-uuid-fake-1",
          mentions: [
            { mri: "8:orgid:11111111-1111-1111-1111-111111111111", displayName: "Maya Lin" },
          ],
        });
        expect(sent.plainText).toBe("Teamdust architecture verification message @Maya Lin");
        expect(sent.subject).toBe("Weekly Sync");
        expect(sent.clientMessageId).toBe("client-uuid-fake-1");
        expect(sent.contentHtml).toContain(
          `<span itemtype="http://schema.skype.com/Mention" itemid="0">@Maya Lin</span>`,
        );

        const pinned = yield* teams.pinMessage({
          tenantId: dm.tenantId,
          conversationId: dm.id,
          messageId: sent.id,
          pinned: true,
        });
        expect(pinned.pinned).toBe(true);

        const bookmarked = yield* teams.bookmarkMessage({
          tenantId: dm.tenantId,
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
            tenantId: dm.tenantId,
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
          tenantId: dm.tenantId,
          conversationId: dm.id,
          messageId: sent.id,
          reactionKey: "heart",
          action: "add",
        });
        expect(reacted.reactions.some((r) => r.key === "heart" && r.selfReacted)).toBe(true);

        const edited = yield* teams.editMessage({
          tenantId: dm.tenantId,
          conversationId: dm.id,
          messageId: sent.id,
          content: "Teamdust updated verification message",
        });
        expect(edited.plainText).toBe("Teamdust updated verification message");
        expect(edited.editedAt).not.toBeNull();

        const hits = yield* teams.searchMessages({ query: "verification" });
        expect(hits.some((hit) => hit.messageId === sent.id)).toBe(true);

        const deleted = yield* teams.deleteMessage({
          tenantId: dm.tenantId,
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
            tenantId: firstEvent.tenantId,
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

        const countsBeforeRead = yield* teams.getCounts();
        expect(countsBeforeRead.unreadActivity).toBeGreaterThanOrEqual(1);
        yield* teams.markConversationRead({
          tenantId: dm.tenantId,
          conversationId: dm.id,
          read: true,
        });
        const countsAfterRead = yield* teams.getCounts();
        expect(countsAfterRead.unreadActivity).toBeLessThan(countsBeforeRead.unreadActivity);

        const muted = yield* teams.setMuted({
          tenantId: dm.tenantId,
          conversationId: dm.id,
          muted: true,
        });
        expect(muted.muted).toBe(true);
        const unmuted = yield* teams.setMuted({
          tenantId: dm.tenantId,
          conversationId: dm.id,
          muted: false,
        });
        expect(unmuted.muted).toBe(false);

        const typingRes = yield* teams.sendTyping({
          tenantId: dm.tenantId,
          conversationId: dm.id,
        });
        expect(typingRes.sent).toBe(true);

        yield* teams.snoozeConversation({
          tenantId: dm.tenantId,
          conversationId: dm.id,
          until: "2000-01-01T00:00:00.000Z",
        });
        yield* teams.syncNow;
        const woke = yield* teams.getConversation({ conversationId: dm.id });
        expect(woke.snoozedUntil).toBeNull();
        expect(woke.isUnread).toBe(true);

        const studioConversations = yield* teams.listConversations({ tenantId: "tenant-studio" });
        const studioDm = studioConversations[0];
        expect(studioDm).toBeDefined();
        yield* teams.snoozeConversation({
          tenantId: "tenant-studio",
          conversationId: studioDm!.id,
          until: "2000-01-01T00:00:00.000Z",
        });
        yield* teams.reconnectRealtime;
        const wokeStudio = yield* teams.getConversation({
          tenantId: "tenant-studio",
          conversationId: studioDm!.id,
        });
        expect(wokeStudio.snoozedUntil).toBeNull();
        expect(wokeStudio.isUnread).toBe(true);
      }).pipe(Effect.provide(makeTestLayer())),
    );
  });

  it("blocks ambiguous and cross-tenant writes with TenantMismatchError", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const teams = yield* TeamsService;

        const omittedSend = yield* Effect.exit(
          teams.sendMessage({
            conversationId: "19:maya_dirk@unq.gbl.spaces",
            content: "ambiguous tenant send",
          }),
        );
        expect(failureTag(omittedSend)).toBe("TenantMismatchError");

        const omittedPresence = yield* Effect.exit(
          teams.setAvailability({
            availability: "Busy",
          }),
        );
        expect(failureTag(omittedPresence)).toBe("TenantMismatchError");

        const unknownTenant = yield* Effect.exit(
          teams.sendMessage({
            tenantId: "tenant-unknown",
            conversationId: "19:maya_dirk@unq.gbl.spaces",
            content: "unknown tenant",
          }),
        );
        expect(failureTag(unknownTenant)).toBe("TenantMismatchError");

        const crossTenantSend = yield* Effect.exit(
          teams.sendMessage({
            tenantId: "tenant-acme",
            conversationId: "19:elena_dirk@unq.gbl.spaces",
            content: "wrong tenant",
          }),
        );
        expect(failureTag(crossTenantSend)).toBe("TenantMismatchError");
        if (Exit.isFailure(crossTenantSend)) {
          const err = Cause.findErrorOption(crossTenantSend.cause);
          expect(Option.isSome(err)).toBe(true);
          if (Option.isSome(err) && err.value._tag === "TenantMismatchError") {
            expect(err.value.expectedTenantId).toBe("tenant-acme");
            expect(err.value.actualTenantId).toBe("tenant-studio");
          }
        }

        const crossTenantFavorite = yield* Effect.exit(
          teams.setFavorite({
            tenantId: "tenant-studio",
            conversationId: "19:maya_dirk@unq.gbl.spaces",
            favorite: false,
          }),
        );
        expect(failureTag(crossTenantFavorite)).toBe("TenantMismatchError");

        const crossTenantDelete = yield* Effect.exit(
          teams.deleteMessage({
            tenantId: "tenant-acme",
            conversationId: "19:elena_dirk@unq.gbl.spaces",
            messageId: "m-studio-1",
          }),
        );
        expect(failureTag(crossTenantDelete)).toBe("TenantMismatchError");

        const crossTenantRsvp = yield* Effect.exit(
          teams.rsvpMeeting({
            tenantId: "tenant-studio",
            eventId: "evt-arch-sync",
            action: "decline",
          }),
        );
        expect(failureTag(crossTenantRsvp)).toBe("TenantMismatchError");

        const unknownSwitch = yield* Effect.exit(
          teams.switchAccount({ tenantId: "tenant-unknown" }),
        );
        expect(failureTag(unknownSwitch)).toBe("TenantMismatchError");
        if (Exit.isFailure(unknownSwitch)) {
          const err = Cause.findErrorOption(unknownSwitch.cause);
          expect(Option.isSome(err)).toBe(true);
          if (Option.isSome(err) && err.value._tag === "TenantMismatchError") {
            expect(err.value.expectedTenantId).toBe("tenant-unknown");
          }
        }

        const studioCounts = yield* teams.getCounts({ tenantId: "tenant-studio" });
        expect(studioCounts.unreadChats).toBe(1);
        expect(studioCounts.unreadChannels).toBe(0);
      }).pipe(Effect.provide(makeTestLayer())),
    );
  });
});
