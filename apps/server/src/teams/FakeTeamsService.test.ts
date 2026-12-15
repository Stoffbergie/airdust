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
          content: "Teamdust architecture verification message",
        });
        expect(sent.plainText).toBe("Teamdust architecture verification message");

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
      }).pipe(Effect.provide(makeTestLayer())),
    );
  });
});
