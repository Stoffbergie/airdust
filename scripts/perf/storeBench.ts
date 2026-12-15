// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Benchmarks Teamdust's real CacheDb SQLite + FTS5 queries and rich message parser on a 50k-message multi-tenant store.
import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";

import type { Conversation, Message } from "@teamdust/contracts";

import { openCacheDb } from "../../apps/server/src/store/CacheDb.ts";
import { parseMessageCards, parseRichMessageHtml } from "../../packages/shared/src/richMessage.ts";
import {
  median,
  roundMetric,
  type MetricCheck,
  type MetricSample,
  type SuiteOutput,
} from "./types.ts";

const STORE_VERSION = "v2";
const TENANT_ACME = "tenant-acme";
const TENANT_STUDIO = "tenant-studio";
const CONVERSATION_COUNT = 200;
const MESSAGES_PER_CONVERSATION = 250;
const TOTAL_MESSAGES = CONVERSATION_COUNT * MESSAGES_PER_CONVERSATION;
const BENCH_RUNS = 5;
const BASE_MS = Date.parse("2026-10-01T00:00:00.000Z");

const SAMPLE_RICH_HTML = [
  `<blockquote itemscope="" itemtype="http://schema.skype.com/Reply" itemid="m-0"><strong itemprop="mri">Maya</strong><p itemprop="copymessagepiece">Previous note</p></blockquote>`,
  `<p>Hey <span itemtype="http://schema.skype.com/Mention" itemid="0">@Maya Lin</span>, <strong>deployment latency</strong> dropped to <em>1.4 ms</em> after aligning <code>messages_fts.rowid</code>.</p>`,
  `<pre><code class="language-ts">const hits = db.searchMessages({ tenantId: "tenant-acme", query: "deployment latency" });\n</code></pre>`,
  `<ul><li>FTS5 delete is O(log N)</li><li>Pagination cursor stays deterministic</li><li><a href="https://github.com/Stoffbergie/teamdust">Repository</a></li></ul>`,
  `<a href="javascript:alert(1)">bad-link</a><script>window.pwned = true</script><iframe src="https://evil.example"></iframe>`,
  `<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" alt="bad" /><img src="https://cdn.example.com/chart.png" alt="chart" onerror="alert(1)" />`,
].join("");

const SAMPLE_ADAPTIVE_CARD = {
  contentType: "application/vnd.microsoft.card.adaptive",
  content: {
    type: "AdaptiveCard",
    version: "1.4",
    body: [
      { type: "TextBlock", text: "Deploy Passed: teamdust main", weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: "2m 11s · 0 regressions", isSubtle: true },
      {
        type: "FactSet",
        facts: [
          { title: "Workflow", value: "Checks, tests & build" },
          { title: "Store", value: "50,000 messages" },
        ],
      },
    ],
    actions: [
      {
        type: "Action.OpenUrl",
        title: "Open run",
        url: "https://github.com/Stoffbergie/teamdust/actions",
      },
      {
        type: "Action.OpenUrl",
        title: "Blocked",
        url: "javascript:alert(1)",
      },
    ],
  },
};

function buildSyntheticStore(dbPath: string): void {
  const tempPath = `${dbPath}.tmp.${process.pid}`;
  NodeFs.rmSync(tempPath, { force: true });
  NodeFs.rmSync(`${tempPath}-wal`, { force: true });
  NodeFs.rmSync(`${tempPath}-shm`, { force: true });

  const db = openCacheDb(tempPath);
  try {
    const conversations: Array<Conversation> = [];
    for (let convIdx = 0; convIdx < CONVERSATION_COUNT; convIdx += 1) {
      const tenantId = convIdx < 160 ? TENANT_ACME : TENANT_STUDIO;
      const isChannel = convIdx % 5 === 0;
      const isUnread = convIdx < 24;
      const isFavorite = convIdx < 8;
      const isSaved = convIdx % 17 === 0;
      const id = isChannel
        ? `19:bench_chan_${convIdx}@thread.tacv2`
        : `19:bench_dm_${convIdx}@unq.gbl.spaces`;
      conversations.push({
        id,
        tenantId,
        kind: isChannel ? "channel" : "dm",
        title: isChannel ? `Channel ${convIdx}` : `Person ${convIdx}`,
        teamId: isChannel ? "team-core" : null,
        teamName: isChannel ? "Core Engineering" : null,
        channelName: isChannel ? `Channel ${convIdx}` : null,
        lastMessageText: `Latest update in conversation ${convIdx}`,
        lastMessageAt: new Date(BASE_MS + (convIdx + 1) * 600_000).toISOString(),
        lastMessageFrom: `Person ${convIdx}`,
        unreadCount: isUnread ? 2 : 0,
        isUnread,
        favorite: isFavorite,
        muted: false,
        saved: isSaved,
        snoozedUntil: convIdx === 12 ? "2099-01-01T00:00:00.000Z" : null,
        memberCount: isChannel ? 14 : 2,
        members: [],
        otherMri: isChannel ? null : `8:orgid:user-${convIdx}`,
        consumptionHorizon: null,
      });
    }
    db.upsertConversations(conversations);

    const topics = [
      "Quarterly architecture review and sqlite cache synchronization notes.",
      "Keyboard navigation smoothness and frame budget verification.",
      "Trouter websocket heartbeat cadence and reconnect jitter tuning.",
      "Release pack delta verification and macOS notarization pipeline.",
      "Multi-tenant account isolation audit and bearer token scopes.",
    ];

    const chunkSize = 2_500;
    let batch: Array<Message> = [];
    for (let convIdx = 0; convIdx < CONVERSATION_COUNT; convIdx += 1) {
      const conv = conversations[convIdx]!;
      for (let msgIdx = 0; msgIdx < MESSAGES_PER_CONVERSATION; msgIdx += 1) {
        const globalIdx = convIdx * MESSAGES_PER_CONVERSATION + msgIdx;
        const isNeedleAcme = conv.tenantId === TENANT_ACME && globalIdx % 2_000 === 42;
        const isNeedleStudio = conv.tenantId === TENANT_STUDIO && globalIdx % 2_000 === 42;
        let plainText = `Message #${globalIdx}: ${topics[globalIdx % topics.length]}`;
        if (isNeedleAcme) {
          plainText = `Acme deployment latency benchmark report #${globalIdx} with acmeOnlyMarker`;
        } else if (isNeedleStudio) {
          plainText = `Studio deployment latency benchmark report #${globalIdx} with studioOnlyMarker`;
        }
        const isSelf = msgIdx % 2 === 0;
        batch.push({
          id: `bench-msg-${String(globalIdx).padStart(6, "0")}`,
          conversationId: conv.id,
          tenantId: conv.tenantId,
          rootMessageId: null,
          subject: msgIdx % 40 === 0 ? `Update ${msgIdx}` : null,
          fromMri: isSelf ? "8:orgid:self" : `8:orgid:user-${convIdx}`,
          fromDisplayName: isSelf ? "Dirk Beukes" : `Person ${convIdx}`,
          contentHtml: `<p>${plainText}</p>`,
          plainText,
          messageType: "RichText/Html",
          createdAt: new Date(BASE_MS + globalIdx * 1_000).toISOString(),
          editedAt: null,
          deleted: false,
          isSelf,
          pinned: false,
          bookmarked: globalIdx % 5_000 === 0,
          reactions: [],
          attachments: [],
          cards: [],
          quote: null,
          mentions: [],
          replyCount: 0,
          readByCount: isSelf ? 2 : 1,
        });
        if (batch.length >= chunkSize) {
          db.upsertMessages(batch);
          batch = [];
        }
      }
    }
    if (batch.length > 0) {
      db.upsertMessages(batch);
    }

    db.upsertCalendarEvents(
      Array.from({ length: 12 }, (_, idx) => ({
        id: `bench-evt-${idx}`,
        tenantId: idx < 8 ? TENANT_ACME : TENANT_STUDIO,
        subject: `Standup ${idx}`,
        organizerName: "Maya Lin",
        organizerEmail: "maya@acme.dev",
        startAt: new Date(BASE_MS + idx * 3_600_000).toISOString(),
        endAt: new Date(BASE_MS + idx * 3_600_000 + 1_800_000).toISOString(),
        isAllDay: false,
        location: "Teams",
        joinUrl: "https://teams.microsoft.com/l/meetup-join/bench",
        conversationId: null,
        responseStatus: "accepted",
        isOnlineMeeting: true,
        attendees: [],
      })),
    );
  } finally {
    db.close();
  }

  NodeFs.renameSync(tempPath, dbPath);
  NodeFs.rmSync(`${tempPath}-wal`, { force: true });
  NodeFs.rmSync(`${tempPath}-shm`, { force: true });
}

function cacheDbSourceDigest(): string {
  const cacheDbPath = NodePath.resolve(
    import.meta.dirname,
    "../../apps/server/src/store/CacheDb.ts",
  );
  const source = NodeFs.readFileSync(cacheDbPath);
  return NodeCrypto.createHash("sha256").update(source).digest("hex").slice(0, 12);
}

function ensureSyntheticStore(): string {
  const cacheDir = NodePath.join(NodeOs.tmpdir(), "teamdust-perf-store");
  NodeFs.mkdirSync(cacheDir, { recursive: true });
  const digest = cacheDbSourceDigest();
  const dbPath = NodePath.join(cacheDir, `cache-${STORE_VERSION}-${TOTAL_MESSAGES}-${digest}.db`);
  if (!NodeFs.existsSync(dbPath)) {
    buildSyntheticStore(dbPath);
  }
  return dbPath;
}

function measureMedian(fn: () => void): number {
  fn();
  const timings: Array<number> = [];
  for (let run = 0; run < BENCH_RUNS; run += 1) {
    const start = performance.now();
    fn();
    timings.push(performance.now() - start);
  }
  return median(timings);
}

/**
 * Benchmarks CacheDb queries, FTS5 indexing/search, and rich message parsing on a 50k-message
 * store.
 */
export function runStoreSuite(): SuiteOutput {
  const startedAt = performance.now();
  const baseDbPath = ensureSyntheticStore();
  const scratchDir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "teamdust-perf-run-"));
  const workDbPath = NodePath.join(scratchDir, "cache.db");
  NodeFs.copyFileSync(baseDbPath, workDbPath);

  try {
    const db = openCacheDb(workDbPath);
    try {
      const targetConv = "19:bench_dm_1@unq.gbl.spaces";
      const listConversationsMs = measureMedian(() => {
        db.listConversations({ tenantId: TENANT_ACME, limit: 100 });
      });

      const listMessagesPage50Ms = measureMedian(() => {
        db.listMessagesPage({ tenantId: TENANT_ACME, conversationId: targetConv, limit: 50 });
      });

      const ftsSearchMs = measureMedian(() => {
        db.searchMessages({ tenantId: TENANT_ACME, query: "deployment latency", limit: 30 });
      });

      const nowIso = new Date(BASE_MS + 10_000_000).toISOString();
      const todayStart = new Date(BASE_MS).toISOString();
      const todayEnd = new Date(BASE_MS + 86_400_000).toISOString();
      const getCountsMs = measureMedian(() => {
        db.getCounts(TENANT_ACME, nowIso, todayStart, todayEnd);
      });

      let batchCounter = 0;
      const batchUpsert100Ms = measureMedian(() => {
        batchCounter += 1;
        const batch: Array<Message> = Array.from({ length: 100 }, (_, idx) => ({
          id: `live-sync-${batchCounter}-${idx}`,
          conversationId: targetConv,
          tenantId: TENANT_ACME,
          rootMessageId: null,
          subject: null,
          fromMri: "8:orgid:maya",
          fromDisplayName: "Maya Lin",
          contentHtml: `<p>Live sync batch ${batchCounter} item ${idx}</p>`,
          plainText: `Live sync batch ${batchCounter} item ${idx}`,
          messageType: "RichText/Html",
          createdAt: new Date(BASE_MS + 90_000_000 + batchCounter * 1_000 + idx).toISOString(),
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
        }));
        db.upsertMessages(batch);
      });

      const richMessageParseMs = measureMedian(() => {
        for (let idx = 0; idx < 25; idx += 1) {
          parseRichMessageHtml(SAMPLE_RICH_HTML, {
            mentions: [{ mri: "8:orgid:maya", displayName: "Maya Lin" }],
          });
          parseMessageCards([SAMPLE_ADAPTIVE_CARD]);
        }
      });

      const acmeHits = db.searchMessages({ tenantId: TENANT_ACME, query: "studioOnlyMarker" });
      const studioHits = db.searchMessages({ tenantId: TENANT_STUDIO, query: "acmeOnlyMarker" });
      const ownAcmeHits = db.searchMessages({ tenantId: TENANT_ACME, query: "acmeOnlyMarker" });
      const tenantIsolated =
        acmeHits.length === 0 && studioHits.length === 0 && ownAcmeHits.length > 0;

      const deleteTargetId = "bench-delete-check-1";
      db.upsertMessages([
        {
          id: deleteTargetId,
          conversationId: targetConv,
          tenantId: TENANT_ACME,
          rootMessageId: null,
          subject: null,
          fromMri: "8:orgid:maya",
          fromDisplayName: "Maya Lin",
          contentHtml: "<p>uniqueEphemeralDeleteToken987</p>",
          plainText: "uniqueEphemeralDeleteToken987",
          messageType: "RichText/Html",
          createdAt: new Date(BASE_MS + 99_000_000).toISOString(),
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
      const foundBeforeDelete =
        db.searchMessages({ tenantId: TENANT_ACME, query: "uniqueEphemeralDeleteToken987" })
          .length === 1;
      db.markMessageDeleted(TENANT_ACME, targetConv, deleteTargetId);
      const goneAfterDelete =
        db.searchMessages({ tenantId: TENANT_ACME, query: "uniqueEphemeralDeleteToken987" })
          .length === 0;

      const seenIds = new Set<string>();
      let cursor: string | undefined;
      let duplicateFound = false;
      for (let pageIdx = 0; pageIdx < 3; pageIdx += 1) {
        const page = db.listMessagesPage({
          tenantId: TENANT_ACME,
          conversationId: "19:bench_dm_2@unq.gbl.spaces",
          before: cursor,
          limit: 50,
        });
        for (const msg of page.messages) {
          if (seenIds.has(msg.id)) duplicateFound = true;
          seenIds.add(msg.id);
        }
        cursor = page.nextBefore ?? undefined;
      }

      const parsedAst = parseRichMessageHtml(SAMPLE_RICH_HTML, {
        mentions: [{ mri: "8:orgid:maya", displayName: "Maya Lin" }],
      });
      const parsedCards = parseMessageCards([SAMPLE_ADAPTIVE_CARD]);
      const serialized = JSON.stringify({ parsedAst, parsedCards });
      const xssClean =
        !serialized.includes("javascript:") &&
        !serialized.includes("pwned") &&
        !serialized.includes("evil.example") &&
        !serialized.includes("svg+xml") &&
        !serialized.includes("onerror");

      const samples: ReadonlyArray<MetricSample> = [
        {
          id: "store.listConversationsMs",
          group: "store",
          value: roundMetric(listConversationsMs, "ms"),
          unit: "ms",
        },
        {
          id: "store.listMessagesPage50Ms",
          group: "store",
          value: roundMetric(listMessagesPage50Ms, "ms"),
          unit: "ms",
        },
        {
          id: "store.ftsSearchMs",
          group: "store",
          value: roundMetric(ftsSearchMs, "ms"),
          unit: "ms",
        },
        {
          id: "store.getCountsMs",
          group: "store",
          value: roundMetric(getCountsMs, "ms"),
          unit: "ms",
        },
        {
          id: "store.batchUpsert100Ms",
          group: "store",
          value: roundMetric(batchUpsert100Ms, "ms"),
          unit: "ms",
        },
        {
          id: "store.richMessageParseMs",
          group: "store",
          value: roundMetric(richMessageParseMs, "ms"),
          unit: "ms",
        },
      ];

      const checks: ReadonlyArray<MetricCheck> = [
        {
          id: "store.ftsTenantIsolation",
          group: "store",
          passed: tenantIsolated,
          detail: tenantIsolated
            ? `Isolated across ${TOTAL_MESSAGES.toLocaleString()} messages (${ownAcmeHits.length} Acme hits, 0 cross-tenant leaks)`
            : `Cross-tenant search leak detected (acme->studio=${acmeHits.length}, studio->acme=${studioHits.length})`,
        },
        {
          id: "store.ftsDeletedExclusion",
          group: "store",
          passed: foundBeforeDelete && goneAfterDelete,
          detail:
            foundBeforeDelete && goneAfterDelete
              ? "Deleted message removed from FTS5 immediately via rowid"
              : `foundBeforeDelete=${String(foundBeforeDelete)}, goneAfterDelete=${String(goneAfterDelete)}`,
        },
        {
          id: "store.cursorNoDuplicates",
          group: "store",
          passed: !duplicateFound && seenIds.size === 150,
          detail: `3 pages x 50 returned ${seenIds.size} unique messages (duplicates=${String(duplicateFound)})`,
        },
        {
          id: "store.xssSanitized",
          group: "store",
          passed: xssClean,
          detail: xssClean
            ? "Stripped script, iframe, javascript:, onerror, and SVG data URI across HTML + Adaptive Card"
            : "Unsanitized XSS token leaked into parsed AST or card",
        },
      ];

      return {
        samples,
        checks,
        durationMs: performance.now() - startedAt,
      };
    } finally {
      db.close();
    }
  } finally {
    NodeFs.rmSync(scratchDir, { recursive: true, force: true });
  }
}
