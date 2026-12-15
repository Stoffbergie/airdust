import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

// @effect-diagnostics globalDate:off -- Seeds deterministic relative timestamps for fake sample data.
import {
  ConversationNotFoundError,
  InvalidInputError,
  MessageNotFoundError,
  TenantMismatchError,
  type Account,
  type ActivityItem,
  type CalendarEvent,
  type Conversation,
  type EngineStatus,
  type Message,
  type PresenceInfo,
  type Team,
  type TeamsChange,
  type UserProfile,
} from "@teamdust/contracts";
import {
  buildForwardedMessageHtml,
  buildQuoteReplyHtml,
  escapeHtml,
  htmlToPlainText,
  injectTeamsMentionMarkup,
  MAX_ATTACHMENT_BYTES,
  normalizePreviewText,
} from "@teamdust/shared/messageFormat";

import { CacheDb, type CacheDbHandle } from "../store/CacheDb.ts";
import { TeamsService } from "./TeamsService.ts";
import {
  findConversationForWrite,
  requireCalendarEventInTenant,
  requireConversationInTenant,
  resolveWriteTenantFromAccounts,
} from "./tenantGuards.ts";

const TENANT_ACME = "tenant-acme";
const TENANT_STUDIO = "tenant-studio";

const SELF_MRI_ACME = "8:orgid:00000000-0000-0000-0000-000000000001";
const SELF_MRI_STUDIO = "8:orgid:00000000-0000-0000-0000-000000000002";
const SAMPLE_CHART_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAABgCAIAAAAVRe7OAAAB7ElEQVR4nO3Xy2kEMRAA0Q3CJ0fhTJ2B4/RxD4ZlmWE+LetbXVAnM41EvwXhx8fnl4F7DL+BNU1geALDExiewPAEhicwPIHhCQxPYHgCwxMYnsDwBIYnMDyB4QkMT2B4AsMTGJ7A8ASGJzA8geEJDE9geALDExiewPDWBv7++R1+h8kbAFxRZWngPpdfCXg/KPBlKYDn/B0IfD3YGripwZLAdy6dAbjpHkLNAlw2yAOuri5whcGyi5GBa21kdeAO/xcsBrz5TODLsgCXLU7gko2sBdzu7VgV+PKKSYDb7SGUwGfXGAJc1/i/wAUbQQJX3AMEuIAKCVx2Ihn4/UuBBT48UWCB7w4KPAB489kQ4PNBgccAFwxWB65oXAF4v5GcwNFBPnD0NaUCl12VDPz6WGCBD08UeBbgd85RwNHXVOAewCeD3YAvbyjwAODoIB94s5G0wKHBFMCh1xQMvB/MDvz3R4HnAn6pDAQOvaYCdwI+GuwJHHpNBe4EfHKiwKmBQ4MpgN83khl4P5gd+P5rygbeDAp8d30CdwU+QuoJfP81Fbgf8MmswKmBi6cEhgMXT6GAbfIEhicwPIHhCQxPYHgCwxMYnsDwBIYnMDyB4QkMT2B4AsMTGJ7A8ASGJzA8geEJDE9geALDExjeEzhFZ3VQU+YLAAAAAElFTkSuQmCC";

interface FakeTenantSeed {
  readonly account: Account;
  readonly profiles: ReadonlyArray<UserProfile>;
  readonly presence: ReadonlyArray<PresenceInfo>;
  readonly teams: ReadonlyArray<Team>;
  readonly conversations: ReadonlyArray<Conversation>;
  readonly messages: ReadonlyArray<Message>;
  readonly readReceipts?: ReadonlyArray<{
    readonly conversationId: string;
    readonly receipts: ReadonlyArray<{
      readonly userMri: string;
      readonly readUpToMs: number;
      readonly readAtMs?: number | null;
    }>;
  }>;
  readonly calendar: ReadonlyArray<CalendarEvent>;
  readonly activity: ReadonlyArray<ActivityItem>;
}

function isoOffset(nowMs: number, minutesDelta: number): string {
  return new Date(nowMs + minutesDelta * 60_000).toISOString();
}

function buildArchivedMayaMessages(
  nowMs: number,
  conversationId: string,
  mayaMri: string,
): ReadonlyArray<Message> {
  const archived: Array<Message> = [];
  const topics = [
    "SQLite WAL checkpoint latency stayed under 0.4 ms across the batch.",
    "Synced the sidebar spacing tokens against the quiet monochrome baseline.",
    "Verified keyboard jump navigation across unread chats and channels.",
    "Trimmed redundant RPC snapshots during active typing bursts.",
    "Checked Trouter reconnect jitter after simulated network sleep.",
    "Confirmed attachment previews stay crisp on Retina displays.",
  ];
  for (let index = 1; index <= 120; index += 1) {
    const minutesAgo = 60 + (121 - index) * 18;
    const isSelf = index % 2 === 0;
    const body = `History note #${index}: ${topics[index % topics.length]}`;
    archived.push({
      id: `m-maya-hist-${String(index).padStart(3, "0")}`,
      conversationId,
      tenantId: TENANT_ACME,
      rootMessageId: null,
      subject: null,
      fromMri: isSelf ? SELF_MRI_ACME : mayaMri,
      fromDisplayName: isSelf ? "Dirk Beukes" : "Maya Lin",
      contentHtml: `<p>${body}</p>`,
      plainText: body,
      messageType: "RichText/Html",
      createdAt: isoOffset(nowMs, -minutesAgo),
      editedAt: null,
      deleted: false,
      isSelf,
      pinned: false,
      bookmarked: false,
      reactions: [],
      attachments: [],
      cards: [],
      quote: null,
      mentions: [],
      replyCount: 0,
      readByCount: 2,
    });
  }
  return archived;
}

function buildSeeds(nowMs: number): ReadonlyArray<FakeTenantSeed> {
  const mayaMri = "8:orgid:11111111-1111-1111-1111-111111111111";
  const liamMri = "8:orgid:22222222-2222-2222-2222-222222222222";
  const priyaMri = "8:orgid:33333333-3333-3333-3333-333333333333";
  const tomasMri = "8:orgid:44444444-4444-4444-4444-444444444444";
  const elenaMri = "8:orgid:55555555-5555-5555-5555-555555555555";

  const acmeAccount: Account = {
    tenantId: TENANT_ACME,
    upn: "dirk@acme.dev",
    displayName: "Dirk Beukes",
    skypeId: SELF_MRI_ACME,
    tenantName: "Acme Engineering",
    avatarUrl: null,
    active: true,
  };

  const studioAccount: Account = {
    tenantId: TENANT_STUDIO,
    upn: "dirk@stoff.dev",
    displayName: "Dirk Beukes",
    skypeId: SELF_MRI_STUDIO,
    tenantName: "Stoff Studio",
    avatarUrl: null,
    active: false,
  };

  const dmMayaId = "19:maya_dirk@unq.gbl.spaces";
  const dmLiamId = "19:liam_dirk@unq.gbl.spaces";
  const groupPlatformId = "19:platform_core@thread.v2";
  const meetingStandupId = "19:meeting_standup_daily@thread.v2";
  const chanEngGeneralId = "19:eng_general@thread.tacv2";
  const chanEngReleasesId = "19:eng_releases@thread.tacv2";
  const chanDesignCritId = "19:design_crit@thread.tacv2";
  const studioDmElenaId = "19:elena_dirk@unq.gbl.spaces";

  const acmeSeed: FakeTenantSeed = {
    account: acmeAccount,
    profiles: [
      {
        mri: SELF_MRI_ACME,
        displayName: "Dirk Beukes",
        email: "dirk@acme.dev",
        jobTitle: "Staff Engineer",
        department: "Core Platform",
        companyName: "Acme Engineering",
        tenantName: "Acme Engineering",
        location: "Tbilisi",
        avatarUrl: null,
      },
      {
        mri: mayaMri,
        displayName: "Maya Lin",
        email: "maya@acme.dev",
        jobTitle: "Principal Systems Engineer",
        department: "Core Platform",
        companyName: "Acme Engineering",
        tenantName: "Acme Engineering",
        location: "San Francisco",
        avatarUrl: null,
      },
      {
        mri: liamMri,
        displayName: "Liam O'Connor",
        email: "liam@acme.dev",
        jobTitle: "Engineering Manager",
        department: "Product Infrastructure",
        companyName: "Acme Engineering",
        tenantName: "Acme Engineering",
        location: "Dublin",
        avatarUrl: null,
      },
      {
        mri: priyaMri,
        displayName: "Priya Patel",
        email: "priya@acme.dev",
        jobTitle: "Staff Product Designer",
        department: "Design Systems",
        companyName: "Acme Engineering",
        tenantName: "Acme Engineering",
        location: "London",
        avatarUrl: null,
      },
      {
        mri: tomasMri,
        displayName: "Tomas Novak",
        email: "tomas@acme.dev",
        jobTitle: "Release Engineer",
        department: "Developer Experience",
        companyName: "Acme Engineering",
        tenantName: "Acme Engineering",
        location: "Prague",
        avatarUrl: null,
      },
    ],
    presence: [
      { mri: SELF_MRI_ACME, availability: "Available", activity: "Available", statusMessage: null },
      {
        mri: mayaMri,
        availability: "Available",
        activity: "Available",
        statusMessage: "Reviewing v2 rollout",
      },
      {
        mri: liamMri,
        availability: "Busy",
        activity: "InAMeeting",
        statusMessage: "Back at 2pm",
      },
      { mri: priyaMri, availability: "Available", activity: "Available", statusMessage: null },
      { mri: tomasMri, availability: "Away", activity: "Away", statusMessage: "Grabbing coffee" },
    ],
    teams: [
      {
        id: "team-engineering",
        tenantId: TENANT_ACME,
        name: "Engineering",
        description: "Core product and infrastructure engineering",
        channels: [
          {
            id: chanEngGeneralId,
            teamId: "team-engineering",
            tenantId: TENANT_ACME,
            name: "General",
            description: "Engineering-wide updates and decisions",
            isGeneral: true,
            isFavorite: true,
            unreadCount: 2,
            lastMessageAt: isoOffset(nowMs, -12),
          },
          {
            id: chanEngReleasesId,
            teamId: "team-engineering",
            tenantId: TENANT_ACME,
            name: "Releases",
            description: "Deployments, cutovers, and release verification",
            isGeneral: false,
            isFavorite: true,
            unreadCount: 1,
            lastMessageAt: isoOffset(nowMs, -28),
          },
        ],
      },
      {
        id: "team-design",
        tenantId: TENANT_ACME,
        name: "Design Systems",
        description: "Interaction design, craft, and themes",
        channels: [
          {
            id: chanDesignCritId,
            teamId: "team-design",
            tenantId: TENANT_ACME,
            name: "Critique",
            description: "Async interface reviews",
            isGeneral: false,
            isFavorite: false,
            unreadCount: 0,
            lastMessageAt: isoOffset(nowMs, -95),
          },
        ],
      },
    ],
    conversations: [
      {
        id: dmMayaId,
        tenantId: TENANT_ACME,
        kind: "dm",
        title: "Maya Lin",
        teamId: null,
        teamName: null,
        channelName: null,
        lastMessageText: "Benchmarks just dropped to 1.8 ms on the SQLite FTS5 index!",
        lastMessageAt: isoOffset(nowMs, -4),
        lastMessageFrom: "Maya Lin",
        unreadCount: 2,
        isUnread: true,
        favorite: true,
        muted: false,
        saved: true,
        snoozedUntil: null,
        memberCount: 2,
        members: [
          { mri: SELF_MRI_ACME, displayName: "Dirk Beukes", email: "dirk@acme.dev", role: "Admin" },
          { mri: mayaMri, displayName: "Maya Lin", email: "maya@acme.dev", role: "Admin" },
        ],
        otherMri: mayaMri,
        consumptionHorizon: null,
      },
      {
        id: groupPlatformId,
        tenantId: TENANT_ACME,
        kind: "group",
        title: "Platform Core",
        teamId: null,
        teamName: null,
        channelName: null,
        lastMessageText: "Confirmed: Rust CLI cold start is 2.1 ms and memory stays under 3 MB.",
        lastMessageAt: isoOffset(nowMs, -18),
        lastMessageFrom: "Liam O'Connor",
        unreadCount: 1,
        isUnread: true,
        favorite: true,
        muted: false,
        saved: false,
        snoozedUntil: null,
        memberCount: 4,
        members: [
          { mri: SELF_MRI_ACME, displayName: "Dirk Beukes", email: "dirk@acme.dev", role: "Admin" },
          { mri: mayaMri, displayName: "Maya Lin", email: "maya@acme.dev", role: "User" },
          { mri: liamMri, displayName: "Liam O'Connor", email: "liam@acme.dev", role: "User" },
          { mri: tomasMri, displayName: "Tomas Novak", email: "tomas@acme.dev", role: "User" },
        ],
        otherMri: null,
        consumptionHorizon: null,
      },
      {
        id: dmLiamId,
        tenantId: TENANT_ACME,
        kind: "dm",
        title: "Liam O'Connor",
        teamId: null,
        teamName: null,
        channelName: null,
        lastMessageText: "Can we review the Q4 roadmap before Thursday's sync?",
        lastMessageAt: isoOffset(nowMs, -52),
        lastMessageFrom: "Liam O'Connor",
        unreadCount: 0,
        isUnread: false,
        favorite: false,
        muted: false,
        saved: false,
        snoozedUntil: null,
        memberCount: 2,
        members: [
          { mri: SELF_MRI_ACME, displayName: "Dirk Beukes", email: "dirk@acme.dev", role: "Admin" },
          { mri: liamMri, displayName: "Liam O'Connor", email: "liam@acme.dev", role: "Admin" },
        ],
        otherMri: liamMri,
        consumptionHorizon: null,
      },
      {
        id: meetingStandupId,
        tenantId: TENANT_ACME,
        kind: "meeting",
        title: "Architecture & Release Sync",
        teamId: null,
        teamName: null,
        channelName: null,
        lastMessageText: "Agenda posted: cutover checklist and helper daemon memory numbers.",
        lastMessageAt: isoOffset(nowMs, -75),
        lastMessageFrom: "Priya Patel",
        unreadCount: 0,
        isUnread: false,
        favorite: false,
        muted: false,
        saved: false,
        snoozedUntil: null,
        memberCount: 5,
        members: [
          { mri: SELF_MRI_ACME, displayName: "Dirk Beukes", email: "dirk@acme.dev", role: "Admin" },
          { mri: mayaMri, displayName: "Maya Lin", email: "maya@acme.dev", role: "User" },
          { mri: liamMri, displayName: "Liam O'Connor", email: "liam@acme.dev", role: "User" },
          { mri: priyaMri, displayName: "Priya Patel", email: "priya@acme.dev", role: "User" },
          { mri: tomasMri, displayName: "Tomas Novak", email: "tomas@acme.dev", role: "User" },
        ],
        otherMri: null,
        consumptionHorizon: null,
      },
      {
        id: chanEngGeneralId,
        tenantId: TENANT_ACME,
        kind: "channel",
        title: "General",
        teamId: "team-engineering",
        teamName: "Engineering",
        channelName: "General",
        lastMessageText: "Shipping Teamdust v2 architecture today with Effect 4 and local FTS5.",
        lastMessageAt: isoOffset(nowMs, -12),
        lastMessageFrom: "Maya Lin",
        unreadCount: 2,
        isUnread: true,
        favorite: true,
        muted: false,
        saved: false,
        snoozedUntil: null,
        memberCount: 42,
        members: [
          { mri: SELF_MRI_ACME, displayName: "Dirk Beukes", email: "dirk@acme.dev", role: "Admin" },
          { mri: mayaMri, displayName: "Maya Lin", email: "maya@acme.dev", role: "User" },
          { mri: tomasMri, displayName: "Tomas Novak", email: "tomas@acme.dev", role: "User" },
        ],
        otherMri: null,
        consumptionHorizon: null,
      },
      {
        id: chanEngReleasesId,
        tenantId: TENANT_ACME,
        kind: "channel",
        title: "Releases",
        teamId: "team-engineering",
        teamName: "Engineering",
        channelName: "Releases",
        lastMessageText: "v2.0.0-rc1 signed and notarized cleanly on Apple Silicon.",
        lastMessageAt: isoOffset(nowMs, -28),
        lastMessageFrom: "Tomas Novak",
        unreadCount: 1,
        isUnread: true,
        favorite: false,
        muted: false,
        saved: false,
        snoozedUntil: null,
        memberCount: 18,
        members: [
          { mri: SELF_MRI_ACME, displayName: "Dirk Beukes", email: "dirk@acme.dev", role: "Admin" },
          { mri: tomasMri, displayName: "Tomas Novak", email: "tomas@acme.dev", role: "User" },
        ],
        otherMri: null,
        consumptionHorizon: null,
      },
      {
        id: chanDesignCritId,
        tenantId: TENANT_ACME,
        kind: "channel",
        title: "Critique",
        teamId: "team-design",
        teamName: "Design Systems",
        channelName: "Critique",
        lastMessageText: "Uploaded the updated light and dark theme tokens for Teamdust.",
        lastMessageAt: isoOffset(nowMs, -95),
        lastMessageFrom: "Priya Patel",
        unreadCount: 0,
        isUnread: false,
        favorite: false,
        muted: false,
        saved: false,
        snoozedUntil: null,
        memberCount: 9,
        members: [
          { mri: SELF_MRI_ACME, displayName: "Dirk Beukes", email: "dirk@acme.dev", role: "Admin" },
          { mri: priyaMri, displayName: "Priya Patel", email: "priya@acme.dev", role: "User" },
        ],
        otherMri: null,
        consumptionHorizon: null,
      },
    ],
    messages: [
      ...buildArchivedMayaMessages(nowMs, dmMayaId, mayaMri),
      {
        id: "m-maya-1",
        conversationId: dmMayaId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: mayaMri,
        fromDisplayName: "Maya Lin",
        contentHtml:
          '<p>Morning Dirk! Did you get a chance to test the new <strong>Effect 4</strong> server build? See the <a href="https://github.com/Stoffbergie/teamdust">repo notes</a> for <em>schema details</em> and <s>legacy bridges</s>.</p>',
        plainText:
          "Morning Dirk! Did you get a chance to test the new Effect 4 server build? See the repo notes for schema details and legacy bridges.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -24),
        editedAt: null,
        deleted: false,
        isSelf: false,
        pinned: true,
        bookmarked: false,
        reactions: [{ key: "like", count: 1, userMris: [SELF_MRI_ACME], selfReacted: true }],
        attachments: [
          {
            id: "att-sharepoint-spec",
            name: "Teamdust-v2-Architecture.pdf",
            contentType: "application/pdf",
            url: "https://acme.sharepoint.com/sites/engineering/Shared%20Documents/Teamdust-v2-Architecture.pdf",
            isImage: false,
            sizeBytes: 428_544,
          },
        ],
        cards: [],
        quote: null,
        mentions: [],
        replyCount: 0,
        readByCount: 2,
      },
      {
        id: "m-maya-2",
        conversationId: dmMayaId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: SELF_MRI_ACME,
        fromDisplayName: "Dirk Beukes",
        contentHtml:
          "<p>Yep, zero native C++ addons now thanks to Node 26 <code>node:sqlite</code>.</p><pre><code class=\"language-sql\">PRAGMA journal_mode = WAL;\nSELECT * FROM messages_fts WHERE messages_fts MATCH 'sqlite*';</code></pre>",
        plainText: "Yep, zero native C++ addons now thanks to Node 26 node:sqlite.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -15),
        editedAt: isoOffset(nowMs, -14),
        deleted: false,
        isSelf: true,
        pinned: false,
        bookmarked: true,
        reactions: [{ key: "heart", count: 1, userMris: [mayaMri], selfReacted: false }],
        attachments: [],
        cards: [],
        quote: {
          messageId: "m-maya-1",
          authorName: "Maya Lin",
          content: "Morning Dirk! Did you get a chance to test the new Effect 4 server build?",
          timestamp: isoOffset(nowMs, -24),
        },
        mentions: [],
        replyCount: 0,
        readByCount: 2,
      },
      {
        id: "m-maya-3",
        conversationId: dmMayaId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: mayaMri,
        fromDisplayName: "Maya Lin",
        contentHtml: `<p><span itemtype="http://schema.skype.com/Mention" itemid="0">@Dirk Beukes</span> Benchmarks just dropped to <strong>1.8 ms</strong> on the SQLite FTS5 index! Tracked in https://github.com/Stoffbergie/teamdust/pull/52 and https://linear.app/acme/issue/ENG-412.</p><ul><li>Cold cache open: <code>3.2 ms</code></li><li>FTS5 prefix search: <code>1.8 ms</code></li></ul><p><img src="${SAMPLE_CHART_PNG}" alt="FTS5 Latency Benchmark" /></p>`,
        plainText:
          "@Dirk Beukes Benchmarks just dropped to 1.8 ms on the SQLite FTS5 index! Tracked in https://github.com/Stoffbergie/teamdust/pull/52 and https://linear.app/acme/issue/ENG-412. Cold cache open: 3.2 ms, FTS5 prefix search: 1.8 ms.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -4),
        editedAt: null,
        deleted: false,
        isSelf: false,
        pinned: false,
        bookmarked: false,
        reactions: [{ key: "1f525_fire", count: 1, userMris: [mayaMri], selfReacted: false }],
        attachments: [],
        cards: [],
        quote: null,
        mentions: [{ mri: SELF_MRI_ACME, displayName: "Dirk Beukes" }],
        replyCount: 0,
        readByCount: 1,
      },
      {
        id: "m-maya-4",
        conversationId: dmMayaId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: mayaMri,
        fromDisplayName: "Maya Lin",
        contentHtml:
          '<p>Here is the exact FTS5 query diff that cut the p99:</p><pre><code class="language-diff">@@ -18,2 +18,2 @@\n-SELECT * FROM messages WHERE plain_text LIKE ?;\n+SELECT * FROM messages_fts WHERE messages_fts MATCH ?;</code></pre>',
        plainText: "Here is the exact FTS5 query diff that cut the p99:",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -3),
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
      {
        id: "m-plat-1",
        conversationId: groupPlatformId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: tomasMri,
        fromDisplayName: "Tomas Novak",
        contentHtml: "<p>Pushed the Rust mcp-pipe binary benchmarks to the release tracker.</p>",
        plainText: "Pushed the Rust mcp-pipe binary benchmarks to the release tracker.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -32),
        editedAt: null,
        deleted: false,
        isSelf: false,
        pinned: false,
        bookmarked: false,
        reactions: [{ key: "like", count: 2, userMris: [mayaMri, liamMri], selfReacted: false }],
        attachments: [],
        cards: [
          {
            id: "card-linear-1",
            provider: "Linear",
            title: "ENG-412 · Native Rust mcp-pipe latency targets",
            subtitle: "Moved to **Done** by *Tomas Novak* · `v2.0.0-rc1`",
            summary: "Linear issue ENG-412 updated",
            accent: "accent",
            blocks: [
              {
                _tag: "Facts",
                items: [
                  { title: "Status", value: "Done" },
                  { title: "Priority", value: "High" },
                  { title: "Cold start", value: "2.1 ms" },
                ],
              },
            ],
            actions: [
              {
                title: "Open in Linear",
                url: "https://linear.app/acme/issue/ENG-412",
                style: "default",
              },
            ],
          },
        ],
        quote: null,
        mentions: [],
        replyCount: 0,
        readByCount: 4,
      },
      {
        id: "m-plat-2",
        conversationId: groupPlatformId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: liamMri,
        fromDisplayName: "Liam O'Connor",
        contentHtml: "<p>Confirmed: Rust CLI cold start is 2.1 ms and memory stays under 3 MB.</p>",
        plainText: "Confirmed: Rust CLI cold start is 2.1 ms and memory stays under 3 MB.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -18),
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
        readByCount: 3,
      },
      {
        id: "m-plat-3",
        conversationId: groupPlatformId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: liamMri,
        fromDisplayName: "Liam O'Connor",
        contentHtml: `<p>Here is the sync pipeline, latest health payload, and benchmark table:</p><pre><code class="language-mermaid">flowchart LR\n  T[Teams Trouter] -->|event| S(Effect Server)\n  S --> D[(SQLite WAL)]</code></pre><pre><code class="language-json">{"service":"teamdust","mode":"fake","coldStartMs":2.1,"fts5Ms":1.8,"walEnabled":true}</code></pre><pre><code class="language-csv">Metric,Before,After\nCold start,18.4 ms,2.1 ms\nFTS5 search,14.2 ms,1.8 ms</code></pre>`,
        plainText: "Here is the sync pipeline, latest health payload, and benchmark table:",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -16),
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
        readByCount: 3,
      },
      {
        id: "m-plat-4",
        conversationId: groupPlatformId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: SELF_MRI_ACME,
        fromDisplayName: "Dirk Beukes",
        contentHtml: "<p>Awesome, tagging v2.0.0-rc1 as soon as the soak test clears.</p>",
        plainText: "Awesome, tagging v2.0.0-rc1 as soon as the soak test clears.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -14),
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
        readByCount: 4,
      },
      {
        id: "m-liam-1",
        conversationId: dmLiamId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: liamMri,
        fromDisplayName: "Liam O'Connor",
        contentHtml: "<p>Can we review the Q4 roadmap before Thursday's sync?</p>",
        plainText: "Can we review the Q4 roadmap before Thursday's sync?",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -52),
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
        readByCount: 2,
      },
      {
        id: "m-meet-1",
        conversationId: meetingStandupId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: priyaMri,
        fromDisplayName: "Priya Patel",
        contentHtml: "<p>Agenda posted: cutover checklist and helper daemon memory numbers.</p>",
        plainText: "Agenda posted: cutover checklist and helper daemon memory numbers.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -75),
        editedAt: null,
        deleted: false,
        isSelf: false,
        pinned: false,
        bookmarked: false,
        reactions: [
          { key: "like", count: 3, userMris: [SELF_MRI_ACME, mayaMri, liamMri], selfReacted: true },
        ],
        attachments: [],
        cards: [],
        quote: null,
        mentions: [],
        replyCount: 0,
        readByCount: 5,
      },
      {
        id: "m-chan-root-1",
        conversationId: chanEngGeneralId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: "Teamdust v2 Architecture Rollout",
        fromMri: mayaMri,
        fromDisplayName: "Maya Lin",
        contentHtml:
          '<p><span itemtype="http://schema.skype.com/Mention" itemid="0">@Dirk Beukes</span> Shipping Teamdust v2 architecture today with <strong>Effect 4</strong> and local FTS5.</p><blockquote><p>Zero native SQLite addons, single-digit ms search, and full keyboard navigation.</p></blockquote>',
        plainText:
          "@Dirk Beukes Shipping Teamdust v2 architecture today with Effect 4 and local FTS5. Zero native SQLite addons, single-digit ms search, and full keyboard navigation.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -45),
        editedAt: null,
        deleted: false,
        isSelf: false,
        pinned: true,
        bookmarked: false,
        reactions: [
          {
            key: "heart",
            count: 4,
            userMris: [SELF_MRI_ACME, liamMri, priyaMri, tomasMri],
            selfReacted: true,
          },
        ],
        attachments: [],
        cards: [],
        quote: null,
        mentions: [{ mri: SELF_MRI_ACME, displayName: "Dirk Beukes" }],
        replyCount: 2,
        readByCount: 20,
      },
      {
        id: "m-chan-reply-1",
        conversationId: chanEngGeneralId,
        tenantId: TENANT_ACME,
        rootMessageId: "m-chan-root-1",
        subject: null,
        fromMri: tomasMri,
        fromDisplayName: "Tomas Novak",
        contentHtml: "<p>CI checks ran in 42 seconds flat on Ubuntu!</p>",
        plainText: "CI checks ran in 42 seconds flat on Ubuntu!",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -30),
        editedAt: null,
        deleted: false,
        isSelf: false,
        pinned: false,
        bookmarked: false,
        reactions: [
          { key: "like", count: 2, userMris: [mayaMri, SELF_MRI_ACME], selfReacted: true },
        ],
        attachments: [],
        cards: [],
        quote: null,
        mentions: [],
        replyCount: 0,
        readByCount: 12,
      },
      {
        id: "m-chan-reply-2",
        conversationId: chanEngGeneralId,
        tenantId: TENANT_ACME,
        rootMessageId: "m-chan-root-1",
        subject: null,
        fromMri: SELF_MRI_ACME,
        fromDisplayName: "Dirk Beukes",
        contentHtml: "<p>Next up: native Rust CLI and MCP helper.</p>",
        plainText: "Next up: native Rust CLI and MCP helper.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -12),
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
        readByCount: 8,
      },
      {
        id: "m-rel-1",
        conversationId: chanEngReleasesId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: "v2.0.0-rc1 Release Verification",
        fromMri: tomasMri,
        fromDisplayName: "Tomas Novak",
        contentHtml: "<p>v2.0.0-rc1 signed and notarized cleanly on Apple Silicon.</p>",
        plainText: "v2.0.0-rc1 signed and notarized cleanly on Apple Silicon.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -28),
        editedAt: null,
        deleted: false,
        isSelf: false,
        pinned: false,
        bookmarked: false,
        reactions: [{ key: "like", count: 2, userMris: [mayaMri, priyaMri], selfReacted: false }],
        attachments: [],
        cards: [
          {
            id: "card-github-ci-1",
            provider: "GitHub",
            title: "CI Passed · Stoffbergie/teamdust #46",
            subtitle: "main · Checks, tests & build succeeded in 42s",
            summary: "GitHub Actions workflow passed",
            accent: "good",
            blocks: [
              {
                _tag: "Facts",
                items: [
                  { title: "Workflow", value: "Checks, tests & build" },
                  { title: "Commit", value: "d7e778b" },
                  { title: "Artifact", value: "Teamdust-2.0.0-rc1-arm64.dmg" },
                ],
              },
            ],
            actions: [
              {
                title: "View workflow run",
                url: "https://github.com/Stoffbergie/teamdust/actions",
                style: "positive",
              },
              {
                title: "Release notes",
                url: "https://github.com/Stoffbergie/teamdust/releases",
                style: "default",
              },
            ],
          },
        ],
        quote: null,
        mentions: [],
        replyCount: 0,
        readByCount: 10,
      },
      {
        id: "m-des-1",
        conversationId: chanDesignCritId,
        tenantId: TENANT_ACME,
        rootMessageId: null,
        subject: null,
        fromMri: priyaMri,
        fromDisplayName: "Priya Patel",
        contentHtml: "<p>Uploaded the updated light and dark theme tokens for Teamdust.</p>",
        plainText: "Uploaded the updated light and dark theme tokens for Teamdust.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -95),
        editedAt: null,
        deleted: false,
        isSelf: false,
        pinned: false,
        bookmarked: false,
        reactions: [
          { key: "heart", count: 2, userMris: [SELF_MRI_ACME, mayaMri], selfReacted: true },
        ],
        attachments: [],
        cards: [],
        quote: null,
        mentions: [],
        replyCount: 0,
        readByCount: 7,
      },
    ],
    calendar: [
      {
        id: "evt-arch-sync",
        tenantId: TENANT_ACME,
        subject: "Architecture & Release Sync",
        organizerName: "Maya Lin",
        organizerEmail: "maya@acme.dev",
        startAt: isoOffset(nowMs, 20),
        endAt: isoOffset(nowMs, 50),
        isAllDay: false,
        location: "Microsoft Teams Meeting",
        joinUrl: "https://teams.microsoft.com/l/meetup-join/teamdust-sample-arch-sync",
        conversationId: meetingStandupId,
        responseStatus: "accepted",
        isOnlineMeeting: true,
        attendees: [
          { name: "Maya Lin", email: "maya@acme.dev", responseStatus: "organizer" },
          { name: "Dirk Beukes", email: "dirk@acme.dev", responseStatus: "accepted" },
          { name: "Liam O'Connor", email: "liam@acme.dev", responseStatus: "accepted" },
          { name: "Priya Patel", email: "priya@acme.dev", responseStatus: "tentative" },
        ],
      },
      {
        id: "evt-design-review",
        tenantId: TENANT_ACME,
        subject: "Teamdust Command Palette & Theme Critique",
        organizerName: "Priya Patel",
        organizerEmail: "priya@acme.dev",
        startAt: isoOffset(nowMs, 110),
        endAt: isoOffset(nowMs, 155),
        isAllDay: false,
        location: "Microsoft Teams Meeting",
        joinUrl: "https://teams.microsoft.com/l/meetup-join/teamdust-sample-design-crit",
        conversationId: null,
        responseStatus: "notResponded",
        isOnlineMeeting: true,
        attendees: [
          { name: "Priya Patel", email: "priya@acme.dev", responseStatus: "organizer" },
          { name: "Dirk Beukes", email: "dirk@acme.dev", responseStatus: "notResponded" },
        ],
      },
      {
        id: "evt-tomorrow-retro",
        tenantId: TENANT_ACME,
        subject: "Platform Sprint Retro",
        organizerName: "Liam O'Connor",
        organizerEmail: "liam@acme.dev",
        startAt: isoOffset(nowMs, 24 * 60),
        endAt: isoOffset(nowMs, 24 * 60 + 45),
        isAllDay: false,
        location: "Microsoft Teams Meeting",
        joinUrl: "https://teams.microsoft.com/l/meetup-join/teamdust-sample-retro",
        conversationId: null,
        responseStatus: "accepted",
        isOnlineMeeting: true,
        attendees: [
          { name: "Liam O'Connor", email: "liam@acme.dev", responseStatus: "organizer" },
          { name: "Dirk Beukes", email: "dirk@acme.dev", responseStatus: "accepted" },
          { name: "Tomas Novak", email: "tomas@acme.dev", responseStatus: "accepted" },
        ],
      },
    ],
    activity: [
      {
        id: "act-1",
        tenantId: TENANT_ACME,
        kind: "mention",
        conversationId: dmMayaId,
        conversationTitle: "Maya Lin",
        messageId: "m-maya-3",
        actorName: "Maya Lin",
        preview: "Benchmarks just dropped to 1.8 ms on the SQLite FTS5 index!",
        createdAt: isoOffset(nowMs, -4),
        isUnread: true,
      },
      {
        id: "act-2",
        tenantId: TENANT_ACME,
        kind: "mention",
        conversationId: chanEngGeneralId,
        conversationTitle: "Engineering / General",
        messageId: "m-chan-root-1",
        actorName: "Maya Lin",
        preview: "Shipping Teamdust v2 architecture today with Effect 4 and local FTS5.",
        createdAt: isoOffset(nowMs, -45),
        isUnread: true,
      },
      {
        id: "act-3",
        tenantId: TENANT_ACME,
        kind: "reaction",
        conversationId: dmMayaId,
        conversationTitle: "Maya Lin",
        messageId: "m-maya-2",
        actorName: "Maya Lin",
        preview: "Reacted heart to: Yep, zero native C++ addons now thanks to Node 26 node:sqlite.",
        createdAt: isoOffset(nowMs, -14),
        isUnread: false,
      },
      {
        id: "act-4",
        tenantId: TENANT_ACME,
        kind: "reaction",
        conversationId: dmMayaId,
        conversationTitle: "Maya Lin",
        messageId: "m-maya-2",
        actorName: "Liam O'Connor",
        preview: "Reacted like to: Yep, zero native C++ addons now thanks to Node 26 node:sqlite.",
        createdAt: isoOffset(nowMs, -12),
        isUnread: true,
      },
      {
        id: "act-5",
        tenantId: TENANT_ACME,
        kind: "reply",
        conversationId: chanEngGeneralId,
        conversationTitle: "Engineering / General",
        messageId: "m-chan-reply-1",
        rootMessageId: "m-chan-root-1",
        actorName: "Tomas Novak",
        preview: "CI checks ran in 42 seconds flat on Ubuntu!",
        createdAt: isoOffset(nowMs, -30),
        isUnread: true,
      },
    ],
    readReceipts: [
      {
        conversationId: dmMayaId,
        receipts: [
          {
            userMri: mayaMri,
            readUpToMs: nowMs - 2 * 60_000,
            readAtMs: nowMs - 2 * 60_000,
          },
        ],
      },
      {
        conversationId: groupPlatformId,
        receipts: [
          {
            userMri: mayaMri,
            readUpToMs: nowMs - 14 * 60_000,
            readAtMs: nowMs - 4 * 60_000,
          },
          {
            userMri: liamMri,
            readUpToMs: nowMs - 14 * 60_000,
            readAtMs: nowMs - 8 * 60_000,
          },
          {
            userMri: tomasMri,
            readUpToMs: nowMs - 14 * 60_000,
            readAtMs: nowMs - 11 * 60_000,
          },
        ],
      },
      {
        conversationId: chanEngGeneralId,
        receipts: [
          {
            userMri: mayaMri,
            readUpToMs: nowMs - 12 * 60_000,
            readAtMs: nowMs - 5 * 60_000,
          },
          {
            userMri: tomasMri,
            readUpToMs: nowMs - 12 * 60_000,
            readAtMs: nowMs - 9 * 60_000,
          },
        ],
      },
    ],
  };

  const studioSeed: FakeTenantSeed = {
    account: studioAccount,
    profiles: [
      {
        mri: SELF_MRI_STUDIO,
        displayName: "Dirk Beukes",
        email: "dirk@stoff.dev",
        jobTitle: "Founder",
        department: "Product",
        companyName: "Stoff Studio",
        tenantName: "Stoff Studio",
        location: "Tbilisi",
        avatarUrl: null,
      },
      {
        mri: elenaMri,
        displayName: "Elena Vance",
        email: "elena@stoff.dev",
        jobTitle: "Design Partner",
        department: "Brand",
        companyName: "Stoff Studio",
        tenantName: "Stoff Studio",
        location: "Amsterdam",
        avatarUrl: null,
      },
    ],
    presence: [
      {
        mri: SELF_MRI_STUDIO,
        availability: "Available",
        activity: "Available",
        statusMessage: null,
      },
      {
        mri: elenaMri,
        availability: "Available",
        activity: "Available",
        statusMessage: "Polishing icons",
      },
    ],
    teams: [
      {
        id: "team-studio",
        tenantId: TENANT_STUDIO,
        name: "Stoff Studio",
        description: "Independent product craft",
        channels: [
          {
            id: "19:studio_general@thread.tacv2",
            teamId: "team-studio",
            tenantId: TENANT_STUDIO,
            name: "General",
            description: "Studio updates",
            isGeneral: true,
            isFavorite: true,
            unreadCount: 0,
            lastMessageAt: isoOffset(nowMs, -120),
          },
        ],
      },
    ],
    conversations: [
      {
        id: studioDmElenaId,
        tenantId: TENANT_STUDIO,
        kind: "dm",
        title: "Elena Vance",
        teamId: null,
        teamName: null,
        channelName: null,
        lastMessageText: "The new Teamdust icon looks razor-sharp on Retina.",
        lastMessageAt: isoOffset(nowMs, -35),
        lastMessageFrom: "Elena Vance",
        unreadCount: 1,
        isUnread: true,
        favorite: true,
        muted: false,
        saved: false,
        snoozedUntil: null,
        memberCount: 2,
        members: [
          {
            mri: SELF_MRI_STUDIO,
            displayName: "Dirk Beukes",
            email: "dirk@stoff.dev",
            role: "Admin",
          },
          { mri: elenaMri, displayName: "Elena Vance", email: "elena@stoff.dev", role: "Admin" },
        ],
        otherMri: elenaMri,
        consumptionHorizon: null,
      },
    ],
    messages: [
      {
        id: "m-studio-1",
        conversationId: studioDmElenaId,
        tenantId: TENANT_STUDIO,
        rootMessageId: null,
        subject: null,
        fromMri: elenaMri,
        fromDisplayName: "Elena Vance",
        contentHtml: "<p>The new Teamdust icon looks razor-sharp on Retina.</p>",
        plainText: "The new Teamdust icon looks razor-sharp on Retina.",
        messageType: "RichText/Html",
        createdAt: isoOffset(nowMs, -35),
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
    ],
    calendar: [],
    activity: [
      {
        id: "act-studio-1",
        tenantId: TENANT_STUDIO,
        kind: "mention",
        conversationId: studioDmElenaId,
        conversationTitle: "Elena Vance",
        messageId: "m-studio-1",
        actorName: "Elena Vance",
        preview: "The new Teamdust icon looks razor-sharp on Retina.",
        createdAt: isoOffset(nowMs, -35),
        isUnread: true,
      },
    ],
  };

  return [acmeSeed, studioSeed];
}

function seedIfNeeded(db: CacheDbHandle, seeds: ReadonlyArray<FakeTenantSeed>): void {
  for (const seed of seeds) {
    if (db.hasTenantData(seed.account.tenantId)) continue;
    db.upsertProfiles(seed.account.tenantId, seed.profiles);
    db.upsertPresence(seed.account.tenantId, seed.presence);
    db.upsertTeams(seed.teams);
    db.upsertConversations(seed.conversations);
    db.upsertMessages(seed.messages);
    for (const group of seed.readReceipts ?? []) {
      db.upsertReadReceipts(seed.account.tenantId, group.conversationId, group.receipts);
    }
    db.upsertCalendarEvents(seed.calendar);
    db.upsertActivity(seed.activity);
  }
}

export const layer = Layer.effect(
  TeamsService,
  Effect.gen(function* () {
    const db = yield* CacheDb;
    const nowMs = yield* Clock.currentTimeMillis;
    const seeds = buildSeeds(nowMs);
    seedIfNeeded(db, seeds);

    const accounts = seeds.map((seed) => seed.account);
    const activeTenantRef = yield* Ref.make<string>(TENANT_ACME);
    const nextIdRef = yield* Ref.make(1000);
    const changesHub = yield* PubSub.unbounded<TeamsChange>();
    const statusHub = yield* PubSub.unbounded<EngineStatus>();

    const currentStatus = Effect.gen(function* () {
      const tenantId = yield* Ref.get(activeTenantRef);
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      return {
        mode: "fake",
        state: "ready",
        activeTenantId: tenantId,
        realtimeConnected: true,
        lastSyncAt: nowIso,
        detail: null,
      } satisfies EngineStatus;
    });

    const resolveTenant = (requested?: string) =>
      requested !== undefined ? Effect.succeed(requested) : Ref.get(activeTenantRef);

    const resolveWriteTenant = (requested?: string) =>
      resolveWriteTenantFromAccounts(accounts, requested);

    const selfForTenant = (tenantId: string): Account =>
      accounts.find((account) => account.tenantId === tenantId) ?? accounts[0]!;

    const publishChange = (change: TeamsChange) =>
      PubSub.publish(changesHub, change).pipe(Effect.asVoid);

    const wakeExpiredSnoozes = Effect.gen(function* () {
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      for (const account of accounts) {
        const woken = db.wakeExpiredSnoozes(account.tenantId, nowIso);
        if (woken.length === 0) continue;
        for (const conv of woken) {
          yield* publishChange({
            _tag: "SnoozeExpired",
            tenantId: account.tenantId,
            conversationId: conv.id,
            title: conv.title,
          });
        }
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId: account.tenantId,
          conversationIds: woken.map((c) => c.id),
        });
      }
    });

    yield* Effect.forkScoped(
      wakeExpiredSnoozes.pipe(Effect.repeat(Schedule.spaced("15 seconds")), Effect.ignore),
    );

    return TeamsService.of({
      getStatus: currentStatus,
      statusChanges: Stream.fromEffect(currentStatus).pipe(
        Stream.concat(Stream.fromPubSub(statusHub)),
      ),
      syncNow: wakeExpiredSnoozes.pipe(
        Effect.andThen(currentStatus),
        Effect.tap((status) => PubSub.publish(statusHub, status)),
      ),
      reconnectRealtime: wakeExpiredSnoozes.pipe(
        Effect.andThen(currentStatus),
        Effect.tap((status) => PubSub.publish(statusHub, status)),
      ),

      listAccounts: Ref.get(activeTenantRef).pipe(
        Effect.map((activeId) =>
          accounts.map((account) => ({
            ...account,
            active: account.tenantId === activeId,
          })),
        ),
      ),

      switchAccount: Effect.fn("TeamsService.switchAccount")(function* (input) {
        const found = accounts.find((account) => account.tenantId === input.tenantId);
        if (found === undefined) {
          return yield* new TenantMismatchError({
            expectedTenantId: input.tenantId,
            reason: `Tenant "${input.tenantId}" is not a signed-in Teams account.`,
          });
        }
        yield* Ref.set(activeTenantRef, found.tenantId);
        const status = yield* currentStatus;
        yield* PubSub.publish(statusHub, status);
        yield* publishChange({ _tag: "AccountsUpdated" });
        return status;
      }),

      getCounts: Effect.fn("TeamsService.getCounts")(function* (input) {
        const tenantId = yield* resolveTenant(input?.tenantId);
        const now = yield* DateTime.now;
        return db.getCounts(
          tenantId,
          DateTime.formatIso(now),
          DateTime.formatIso(DateTime.startOf(now, "day")),
          DateTime.formatIso(DateTime.endOf(now, "day")),
        );
      }),

      listConversations: Effect.fn("TeamsService.listConversations")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        return db.listConversations({
          tenantId,
          filter: input.filter,
          kinds: input.kinds,
          query: input.query,
          limit: input.limit,
          nowIso,
        });
      }),

      getConversation: Effect.fn("TeamsService.getConversation")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const found = db.getConversation(tenantId, input.conversationId);
        if (found === null) {
          return yield* new ConversationNotFoundError({ conversationId: input.conversationId });
        }
        return found;
      }),

      createChat: Effect.fn("TeamsService.createChat")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const self = selfForTenant(tenantId);
        const seq = yield* Ref.updateAndGet(nextIdRef, (n) => n + 1);
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const isDm = input.memberMris.length === 1 && !input.topic;
        const id = isDm ? `19:dm_${seq}@unq.gbl.spaces` : `19:group_${seq}@thread.v2`;
        const allProfiles = db.searchPeople(tenantId, "", 100);
        const byMri = new Map(allProfiles.map((p) => [p.mri, p]));
        const members = [
          { mri: self.skypeId, displayName: self.displayName, email: self.upn, role: "Admin" },
          ...input.memberMris.map((mri) => {
            const profile = byMri.get(mri);
            return {
              mri,
              displayName: profile?.displayName ?? mri,
              email: profile?.email ?? null,
              role: "User",
            };
          }),
        ];
        const title =
          input.topic?.trim() ||
          members
            .filter((m) => m.mri !== self.skypeId)
            .map((m) => m.displayName)
            .join(", ") ||
          "New Chat";
        const conversation: Conversation = {
          id,
          tenantId,
          kind: isDm ? "dm" : "group",
          title,
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: input.initialMessage?.trim() ?? "",
          lastMessageAt: nowIso,
          lastMessageFrom: input.initialMessage ? self.displayName : null,
          unreadCount: 0,
          isUnread: false,
          favorite: false,
          muted: false,
          saved: false,
          snoozedUntil: null,
          memberCount: members.length,
          members,
          otherMri: isDm ? (input.memberMris[0] ?? null) : null,
          consumptionHorizon: null,
        };
        db.upsertConversations([conversation]);
        if (input.initialMessage && input.initialMessage.trim().length > 0) {
          const msgId = `m-fake-${seq}`;
          db.upsertMessages([
            {
              id: msgId,
              conversationId: id,
              tenantId,
              rootMessageId: null,
              subject: null,
              fromMri: self.skypeId,
              fromDisplayName: self.displayName,
              contentHtml: `<p>${escapeHtml(input.initialMessage.trim())}</p>`,
              plainText: input.initialMessage.trim(),
              messageType: "RichText/Html",
              createdAt: nowIso,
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
            },
          ]);
        }
        yield* publishChange({ _tag: "ConversationsUpdated", tenantId, conversationIds: [id] });
        return conversation;
      }),

      markConversationRead: Effect.fn("TeamsService.markConversationRead")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        const updated: Conversation = {
          ...existing,
          isUnread: !input.read,
          unreadCount: input.read ? 0 : Math.max(1, existing.unreadCount),
        };
        if (input.read) {
          db.clearConversationSnoozeWoken(tenantId, input.conversationId);
        }
        db.upsertConversations([updated]);
        if (input.read) {
          const clearedActivity = db.markActivityReadForConversation(
            tenantId,
            input.conversationId,
          );
          if (clearedActivity > 0) {
            yield* publishChange({ _tag: "ActivityUpdated", tenantId });
          }
        }
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      setFavorite: Effect.fn("TeamsService.setFavorite")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        const updated: Conversation = { ...existing, favorite: input.favorite };
        db.upsertConversations([updated]);
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      setMuted: Effect.fn("TeamsService.setMuted")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        const updated: Conversation = { ...existing, muted: input.muted };
        db.upsertConversations([updated]);
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      setSaved: Effect.fn("TeamsService.setSaved")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        db.setConversationSaved(tenantId, input.conversationId, input.saved);
        const updated: Conversation = { ...existing, saved: input.saved };
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      snoozeConversation: Effect.fn("TeamsService.snoozeConversation")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        db.setConversationSnoozed(tenantId, input.conversationId, input.until);
        const updated = db.getConversation(tenantId, input.conversationId) ?? {
          ...existing,
          snoozedUntil: input.until,
        };
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      listMessages: Effect.fn("TeamsService.listMessages")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const page = db.listMessagesPage({
          tenantId,
          conversationId: input.conversationId,
          rootMessageId: input.rootMessageId,
          before: input.before,
          limit: input.limit ?? 50,
        });
        return {
          messages: page.messages,
          nextBefore: page.hasMoreInCache ? page.nextBefore : null,
          hasMore: page.hasMoreInCache,
          ...(input.rootMessageId === undefined
            ? { readReceipts: db.listReadReceipts(tenantId, input.conversationId) }
            : {}),
        };
      }),

      sendTyping: Effect.fn("TeamsService.sendTyping")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* findConversationForWrite(db, tenantId, input.conversationId);
        return { sent: existing !== null };
      }),

      sendMessage: Effect.fn("TeamsService.sendMessage")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const conversation = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        const self = selfForTenant(tenantId);
        const seq = yield* Ref.updateAndGet(nextIdRef, (n) => n + 1);
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const format = input.format ?? "text";
        const plainText = format === "html" ? htmlToPlainText(input.content) : input.content.trim();
        const quotedSource =
          input.replyToMessageId !== undefined
            ? db.getMessage(tenantId, input.conversationId, input.replyToMessageId)
            : null;
        const quote =
          quotedSource === null
            ? null
            : {
                messageId: quotedSource.id,
                authorName: quotedSource.fromDisplayName,
                content: normalizePreviewText(quotedSource.plainText, 240),
                timestamp: quotedSource.createdAt,
              };
        const rawInnerHtml = format === "html" ? input.content : `<p>${escapeHtml(plainText)}</p>`;
        const mentionResult = injectTeamsMentionMarkup(rawInnerHtml, input.mentions ?? []);
        const contentHtml =
          quote === null
            ? mentionResult.html
            : buildQuoteReplyHtml({
                quoteMessageId: quote.messageId ?? "",
                quoteAuthorName: quote.authorName,
                quoteText: quote.content,
                replyHtml: mentionResult.html,
              });
        const normalizedSubject = input.subject?.trim() || null;
        const normalizedClientMessageId = input.clientMessageId?.trim() || null;

        const message: Message = {
          id: `m-fake-${seq}`,
          conversationId: input.conversationId,
          tenantId,
          rootMessageId: input.rootMessageId ?? null,
          subject: normalizedSubject,
          fromMri: self.skypeId,
          fromDisplayName: self.displayName,
          contentHtml,
          plainText,
          messageType: "RichText/Html",
          createdAt: nowIso,
          editedAt: null,
          deleted: false,
          isSelf: true,
          pinned: false,
          bookmarked: false,
          reactions: [],
          attachments: [],
          cards: [],
          quote,
          mentions: mentionResult.activeMentions,
          replyCount: 0,
          readByCount: 1,
          clientMessageId: normalizedClientMessageId,
        };
        db.upsertMessages([message]);
        if (input.rootMessageId !== undefined) {
          const root = db.getMessage(tenantId, input.conversationId, input.rootMessageId);
          if (root !== null) {
            db.upsertMessages([{ ...root, replyCount: root.replyCount + 1 }]);
          }
        }
        const previewSource = normalizedSubject ? `${normalizedSubject}: ${plainText}` : plainText;
        db.clearConversationSnoozeWoken(tenantId, input.conversationId);
        db.upsertConversations([
          {
            ...conversation,
            lastMessageText: normalizePreviewText(previewSource),
            lastMessageAt: nowIso,
            lastMessageFrom: self.displayName,
            isUnread: false,
            unreadCount: 0,
          },
        ]);
        yield* publishChange({
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [input.conversationId],
        });
        return message;
      }),

      sendAttachment: Effect.fn("TeamsService.sendAttachment")(function* (input) {
        const bytes = Buffer.from(input.dataBase64, "base64");
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          return yield* new InvalidInputError({
            reason: "Attachment exceeds the 25 MB upload limit.",
          });
        }
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const conversation = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        const self = selfForTenant(tenantId);
        const seq = yield* Ref.updateAndGet(nextIdRef, (n) => n + 1);
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const isImage = input.mimeType.startsWith("image/");
        const caption = input.caption?.trim() || "";
        const dataUrl = `data:${input.mimeType};base64,${input.dataBase64}`;
        const message: Message = {
          id: `m-fake-${seq}`,
          conversationId: input.conversationId,
          tenantId,
          rootMessageId: input.rootMessageId ?? null,
          subject: null,
          fromMri: self.skypeId,
          fromDisplayName: self.displayName,
          contentHtml: caption.length > 0 ? `<p>${escapeHtml(caption)}</p>` : "",
          plainText: caption || input.fileName,
          messageType: "RichText/Html",
          createdAt: nowIso,
          editedAt: null,
          deleted: false,
          isSelf: true,
          pinned: false,
          bookmarked: false,
          reactions: [],
          attachments: [
            {
              id: `att-${seq}`,
              name: input.fileName,
              contentType: input.mimeType,
              url: dataUrl,
              isImage,
              sizeBytes: bytes.byteLength,
            },
          ],
          cards: [],
          quote: null,
          mentions: [],
          replyCount: 0,
          readByCount: 1,
        };
        db.upsertMessages([message]);
        if (input.rootMessageId !== undefined) {
          const root = db.getMessage(tenantId, input.conversationId, input.rootMessageId);
          if (root !== null) {
            db.upsertMessages([{ ...root, replyCount: root.replyCount + 1 }]);
          }
        }
        db.upsertConversations([
          {
            ...conversation,
            lastMessageText: caption || `Attachment: ${input.fileName}`,
            lastMessageAt: nowIso,
            lastMessageFrom: self.displayName,
          },
        ]);
        yield* publishChange({
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [input.conversationId],
        });
        return message;
      }),

      forwardMessage: Effect.fn("TeamsService.forwardMessage")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const sourceConversation = yield* requireConversationInTenant(
          db,
          tenantId,
          input.sourceConversationId,
        );
        const targetConversation = yield* requireConversationInTenant(
          db,
          tenantId,
          input.targetConversationId,
        );
        const sourceMessage = db.getMessage(tenantId, input.sourceConversationId, input.messageId);
        if (sourceMessage === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.sourceConversationId,
            messageId: input.messageId,
          });
        }
        const self = selfForTenant(tenantId);
        const seq = yield* Ref.updateAndGet(nextIdRef, (n) => n + 1);
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const forwardedHtml = buildForwardedMessageHtml({
          originalAuthor: sourceMessage.fromDisplayName,
          sourceTitle: sourceConversation.title,
          originalText: sourceMessage.plainText,
          originalSubject: sourceMessage.subject,
          attachments: sourceMessage.attachments,
          cards: sourceMessage.cards,
          comment: input.comment,
        });
        const plainText = htmlToPlainText(forwardedHtml);
        const message: Message = {
          id: `m-fake-${seq}`,
          conversationId: input.targetConversationId,
          tenantId,
          rootMessageId: null,
          subject: null,
          fromMri: self.skypeId,
          fromDisplayName: self.displayName,
          contentHtml: forwardedHtml,
          plainText,
          messageType: "RichText/Html",
          createdAt: nowIso,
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
        db.upsertMessages([message]);
        db.upsertConversations([
          {
            ...targetConversation,
            lastMessageText: normalizePreviewText(plainText),
            lastMessageAt: nowIso,
            lastMessageFrom: self.displayName,
          },
        ]);
        yield* publishChange({
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.targetConversationId,
        });
        yield* publishChange({
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [input.targetConversationId],
        });
        return message;
      }),

      editMessage: Effect.fn("TeamsService.editMessage")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const format = input.format ?? "text";
        const plainText = format === "html" ? htmlToPlainText(input.content) : input.content.trim();
        const contentHtml = format === "html" ? input.content : `<p>${escapeHtml(plainText)}</p>`;
        const updated: Message = {
          ...existing,
          contentHtml,
          plainText,
          editedAt: nowIso,
        };
        db.upsertMessages([updated]);
        yield* publishChange({
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return updated;
      }),

      deleteMessage: Effect.fn("TeamsService.deleteMessage")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        db.markMessageDeleted(tenantId, input.conversationId, input.messageId);
        yield* publishChange({
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return { deleted: true } as const;
      }),

      reactMessage: Effect.fn("TeamsService.reactMessage")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        const self = selfForTenant(tenantId);
        const remaining = existing.reactions.filter((r) => r.key !== input.reactionKey);
        const current = existing.reactions.find((r) => r.key === input.reactionKey);
        const users = new Set(current?.userMris ?? []);
        if (input.action === "add") {
          users.add(self.skypeId);
        } else {
          users.delete(self.skypeId);
        }
        const nextReactions =
          users.size > 0
            ? [
                ...remaining,
                {
                  key: input.reactionKey,
                  count: users.size,
                  userMris: [...users],
                  selfReacted: users.has(self.skypeId),
                },
              ]
            : remaining;
        const updated: Message = { ...existing, reactions: nextReactions };
        db.upsertMessages([updated]);
        yield* publishChange({
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return updated;
      }),

      pinMessage: Effect.fn("TeamsService.pinMessage")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        db.setMessagePinned(tenantId, input.conversationId, input.messageId, input.pinned);
        const updated: Message = { ...existing, pinned: input.pinned };
        yield* publishChange({
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return updated;
      }),

      bookmarkMessage: Effect.fn("TeamsService.bookmarkMessage")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        db.setMessageBookmarked(tenantId, input.conversationId, input.messageId, input.bookmarked);
        const updated: Message = { ...existing, bookmarked: input.bookmarked };
        yield* publishChange({
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return updated;
      }),

      listBookmarkedMessages: Effect.fn("TeamsService.listBookmarkedMessages")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listBookmarkedMessages(tenantId, input.limit);
      }),

      searchMessages: Effect.fn("TeamsService.searchMessages")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.searchMessages({
          tenantId,
          query: input.query,
          conversationId: input.conversationId,
          limit: input.limit,
        });
      }),

      listTeams: Effect.fn("TeamsService.listTeams")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listTeams(tenantId);
      }),

      listCalendar: Effect.fn("TeamsService.listCalendar")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listCalendarEvents({
          tenantId,
          startAt: input.startAt,
          endAt: input.endAt,
        });
      }),

      rsvpMeeting: Effect.fn("TeamsService.rsvpMeeting")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireCalendarEventInTenant(db, tenantId, input.eventId);
        let responseStatus: CalendarEvent["responseStatus"] = "declined";
        if (input.action === "accept") {
          responseStatus = "accepted";
        } else if (input.action === "tentative") {
          responseStatus = "tentative";
        }
        const updated: CalendarEvent = { ...existing, responseStatus };
        db.upsertCalendarEvents([updated]);
        yield* publishChange({ _tag: "CalendarUpdated", tenantId });
        return updated;
      }),

      listActivity: Effect.fn("TeamsService.listActivity")(function* (input) {
        if (input.allTenants) {
          return db.listActivity({
            allTenants: true,
            unreadOnly: input.unreadOnly,
            limit: input.limit,
          });
        }
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listActivity({
          tenantId,
          unreadOnly: input.unreadOnly,
          limit: input.limit,
        });
      }),

      markActivityRead: Effect.fn("TeamsService.markActivityRead")(function* (input) {
        if (input.all) {
          if (input.allTenants) {
            const updated = db.markAllActivityRead();
            if (updated > 0) {
              const tenantId = yield* resolveTenant(input.tenantId);
              yield* PubSub.publish(changesHub, { _tag: "ActivityUpdated", tenantId });
            }
            return { updated };
          }
          const tenantId = yield* resolveTenant(input.tenantId);
          const updated = db.markAllActivityRead(tenantId);
          if (updated > 0) {
            yield* PubSub.publish(changesHub, { _tag: "ActivityUpdated", tenantId });
          }
          return { updated };
        }
        const tenantId = yield* resolveTenant(input.tenantId);
        const updated = db.markActivityItemsRead(tenantId, input.itemIds ?? []);
        if (updated > 0) {
          yield* PubSub.publish(changesHub, { _tag: "ActivityUpdated", tenantId });
        }
        return { updated };
      }),

      searchPeople: Effect.fn("TeamsService.searchPeople")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.searchPeople(tenantId, input.query, input.limit);
      }),

      getPresence: Effect.fn("TeamsService.getPresence")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.getPresence(tenantId, input.mris);
      }),

      setAvailability: Effect.fn("TeamsService.setAvailability")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const self = selfForTenant(tenantId);
        const updated: PresenceInfo = {
          mri: self.skypeId,
          availability: input.availability,
          activity: input.availability,
          statusMessage: input.statusMessage ?? null,
        };
        db.upsertPresence(tenantId, [updated]);
        yield* publishChange({ _tag: "PresenceUpdated", tenantId, mris: [self.skypeId] });
        return updated;
      }),

      changes: Stream.fromPubSub(changesHub),
    });
  }),
);
