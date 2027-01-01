import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import {
  CHANNELS_SEED,
  MEMBERS_SEED,
  WORKSPACE_ACCOUNTS_SEED,
} from "../../../madeUpData/chatAccountsSeed.ts";
import { CHAT_INBOX_SEED, CHAT_MESSAGES_SEED } from "../../../madeUpData/chatMessagesSeed.ts";
import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { buildChatInboxId } from "../../inbox/chatInboxProjection.ts";
import { rememberPersonPresence } from "../../presence/store/peoplePresence.ts";
import { updateChatContainerMeta } from "../list/chatContainerMeta.ts";
import { saveChatMembers, saveChatPeople } from "../store/people/storedChatPeople.ts";

const DAY_MS = 86_400_000;
const TEAMS_ACCOUNT_ID = "teams:tidewell:dirk";
const SLACK_ACCOUNT_ID = "slack:acme:ws1:dirk";
const SLACK_MEMBER_BY_EMAIL = new Map<
  string,
  { readonly sub: string; readonly member: (typeof MEMBERS_SEED)[number] }
>(
  MEMBERS_SEED.map((member) => [
    member.email.replace("tidewell.co", "acme-studio.co"),
    { sub: `u0${(member.name.split(" ")[0] ?? "").toLowerCase()}`, member },
  ]),
);
const MEMBER_BY_EMAIL = new Map<string, (typeof MEMBERS_SEED)[number]>(
  MEMBERS_SEED.map((member) => [member.email, member]),
);
const MEMBER_BY_FIRST = new Map<string, (typeof MEMBERS_SEED)[number]>(
  MEMBERS_SEED.map((member) => [member.name.split(" ")[0]?.toLowerCase() ?? "", member]),
);

function seedSenderSubjectId(message: { readonly src: string; readonly email: string }): string {
  if (message.src === "slack") {
    return SLACK_MEMBER_BY_EMAIL.get(message.email)?.sub ?? message.email;
  }
  return MEMBER_BY_EMAIL.get(message.email)?.sub ?? message.email;
}

function buildSeedBlocks(body: string): ReadonlyArray<ChatBodyBlock> {
  const spans: Array<ChatTextSpan> = [];
  let cursor = 0;
  for (const match of body.matchAll(/@([A-Za-z]+)/g)) {
    const start = match.index;
    const person = MEMBER_BY_FIRST.get((match[1] ?? "").toLowerCase());
    if (person === undefined) continue;
    if (start > cursor) spans.push({ text: body.slice(cursor, start) });
    spans.push({ text: match[0], mention: true, personId: person.sub });
    cursor = start + match[0].length;
  }
  if (cursor < body.length) spans.push({ text: body.slice(cursor) });
  return [{ kind: "text", spans: spans.length > 0 ? spans : [{ text: body }] }];
}

function seedTeamsMemberEndpoints(store: StoreDb, nowMs: number): void {
  store.db
    .prepare(
      `DELETE FROM identity_endpoints
       WHERE account_id = ? AND source = 'teams'
         AND subject_id NOT LIKE '8:%'
         AND (dm_id IS NULL OR subject_id NOT LIKE 'group-%')`,
    )
    .run(TEAMS_ACCOUNT_ID);
  const insMember = store.db.prepare(
    `INSERT INTO identity_endpoints(
       account_id, source, subject_id, kind, value_norm, display_name, initials, tint, avatar_url, is_self, presence, presence_observed_at, dm_id
     ) VALUES (?, 'teams', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, source, subject_id) DO UPDATE SET
       kind = excluded.kind,
       value_norm = excluded.value_norm,
       display_name = excluded.display_name,
       initials = excluded.initials,
       tint = excluded.tint,
       avatar_url = excluded.avatar_url,
       is_self = excluded.is_self,
       presence = excluded.presence,
       presence_observed_at = excluded.presence_observed_at,
       dm_id = COALESCE(identity_endpoints.dm_id, excluded.dm_id)`,
  );
  const insDm = store.db.prepare(
    `INSERT INTO containers(id, account_id, source, kind, external_id, workspace_name, name, topic, unread_count, member_count, is_included)
     VALUES (?, 'teams:tidewell:dirk', 'teams', 'dm', ?, 'Tidewell Teams', ?, ?, 0, 2, 1)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       topic = excluded.topic`,
  );
  for (const m of MEMBERS_SEED) {
    const rest = [m.name, m.init, m.tint, m.av, m.self, m.pres, nowMs] as const;
    insMember.run(TEAMS_ACCOUNT_ID, m.sub, "mri", m.sub, ...rest, m.dm);
    insMember.run(TEAMS_ACCOUNT_ID, m.email, "email", m.email, ...rest, null);
    if (m.self === 0) rememberPersonPresence(TEAMS_ACCOUNT_ID, m.sub, { presence: m.pres });
    if (m.dm !== null) insDm.run(m.dm, m.dm, m.name, m.preview);
  }
}

function seedTeamsDemoPeople(store: StoreDb, nowMs: number): void {
  seedTeamsMemberEndpoints(store, nowMs);
  saveChatPeople(
    store.db,
    TEAMS_ACCOUNT_ID,
    MEMBERS_SEED.map((m) => ({
      personId: m.sub,
      name: m.name,
      role: m.role,
      email: m.email,
      isSelf: m.self === 1,
      isBot: false,
    })),
    nowMs,
  );
  updateChatContainerMeta(store, "product-launch", {
    membersReadAtMs: nowMs,
    hasAllMembers: true,
  });
  saveChatMembers(store.db, "product-launch", {
    personIds: MEMBERS_SEED.map((m) => m.sub),
    isComplete: true,
  });
}

function seedSlackDemoPeople(store: StoreDb, nowMs: number): void {
  const insMember = store.db.prepare(
    `INSERT INTO identity_endpoints(
       account_id, source, subject_id, kind, value_norm, display_name, initials, tint, avatar_url, is_self, presence, presence_observed_at, dm_id
     ) VALUES (?, 'slack', ?, 'slack_user', ?, ?, ?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(account_id, source, subject_id) DO UPDATE SET
       value_norm = excluded.value_norm,
       display_name = excluded.display_name,
       initials = excluded.initials,
       tint = excluded.tint,
       avatar_url = excluded.avatar_url,
       is_self = excluded.is_self,
       presence = excluded.presence,
       presence_observed_at = excluded.presence_observed_at,
       dm_id = COALESCE(identity_endpoints.dm_id, excluded.dm_id)`,
  );
  const people = [];
  for (const [slackEmail, { sub, member }] of SLACK_MEMBER_BY_EMAIL) {
    insMember.run(
      SLACK_ACCOUNT_ID,
      sub,
      sub,
      member.name,
      member.init,
      member.tint,
      member.av,
      member.self,
      member.pres,
      nowMs,
    );
    if (member.self === 0) rememberPersonPresence(SLACK_ACCOUNT_ID, sub, { presence: member.pres });
    people.push({
      personId: sub,
      name: member.name,
      role: member.role,
      email: slackEmail,
      isSelf: member.self === 1,
      isBot: false,
    });
  }
  saveChatPeople(store.db, SLACK_ACCOUNT_ID, people, nowMs);
}

const EVERYTHING_SEED_CHANNELS = new Set(["architecture", "design-crit"]);
const EVERYTHING_META_JSON = JSON.stringify({ notify: { reach: "everything", fromMs: 0 } });

function seedChannelsAndIdentities(store: StoreDb, nowMs: number): void {
  const insContainer = store.db.prepare(
    `INSERT INTO containers(id, account_id, source, kind, external_id, workspace_name, name, topic, unread_count, member_count, is_included, meta_json)
     VALUES (?, ?, ?, 'channel', ?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(id) DO UPDATE SET
       workspace_name = excluded.workspace_name,
       name = excluded.name,
       topic = excluded.topic,
       member_count = excluded.member_count,
       meta_json = CASE WHEN containers.meta_json = '{}' THEN excluded.meta_json ELSE containers.meta_json END`,
  );
  for (const ch of CHANNELS_SEED) {
    const metaJson = EVERYTHING_SEED_CHANNELS.has(ch.id) ? EVERYTHING_META_JSON : "{}";
    insContainer.run(
      ch.id,
      ch.acc,
      ch.src,
      ch.id,
      ch.ws,
      ch.name,
      ch.topic,
      ch.unread,
      ch.members,
      metaJson,
    );
  }
  seedTeamsDemoPeople(store, nowMs);
  seedSlackDemoPeople(store, nowMs);
}

function seedChatInboxRows(store: StoreDb, dayStart: number): void {
  const insInbox = store.db.prepare(
    `INSERT OR REPLACE INTO inbox_items(
       id, account_id, account_label, source, kind, target_id, thread_id, channel_id,
       sender, initials, tint, avatar_url, title, snippet, time_label, group_label, arrived_at,
       state, unread, flagged
     ) VALUES (?, ?, ?, 'teams', 'channel', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of CHAT_INBOX_SEED) {
    const message = CHAT_MESSAGES_SEED.find(({ id }) => id === r.messageId);
    if (message === undefined) continue;
    const inboxId = buildChatInboxId(message.ch);
    const triage = sqlGet<{
      readonly state: string;
      readonly unread_override: number | null;
      readonly flagged_override: number | null;
    }>(
      store.db,
      `SELECT state, unread_override, flagged_override FROM local_triage_intent WHERE inbox_id = ?`,
      inboxId,
    );
    insInbox.run(
      inboxId,
      message.acc,
      r.label,
      message.id,
      message.ch,
      message.ch,
      message.sender,
      message.init,
      message.tint,
      message.av,
      `#${message.ch}`,
      message.body.slice(0, 180),
      r.time,
      r.group,
      dayStart + message.offsetMs,
      triage?.state ?? "open",
      triage?.unread_override ?? r.unread,
      triage?.flagged_override ?? 0,
    );
  }
}

/**
 * Syncs Teams + Slack accounts, channels, DMs, messages, attachments, and inbox rows into
 * `store.sqlite`.
 */
export function syncChatData(store: StoreDb, nowMs: number): void {
  for (const acc of WORKSPACE_ACCOUNTS_SEED) {
    store.upsertAccount(acc);
  }
  seedChannelsAndIdentities(store, nowMs);
  const dayStart = nowMs - (nowMs % DAY_MS);

  const updateSender = store.db.prepare(
    `UPDATE items SET sender_subject_id = ? WHERE id = ? AND sender_subject_id != ?`,
  );
  for (const m of CHAT_MESSAGES_SEED) {
    const senderSubjectId = seedSenderSubjectId(m);
    store.upsertItem({
      id: m.id,
      accountId: m.acc,
      source: m.src,
      kind: m.parent !== undefined ? "chat_reply" : "chat",
      threadId: m.parent ?? m.ch,
      containerId: m.ch,
      parentItemId: m.parent,
      externalId: m.id,
      globalKey: m.id,
      senderSubjectId,
      senderName: m.sender,
      senderEmail: m.email,
      senderInitials: m.init,
      senderTint: m.tint,
      senderAvatarUrl: m.av,
      createdAt: dayStart + m.offsetMs,
      subject: m.ch,
      snippet: m.body,
      bodyText: m.body,
      flagsMask: m.flags,
      replyCount: m.replies,
      reactionsJson: m.react,
      bodyState: 1,
      richIr: { text: m.body, blocks: buildSeedBlocks(m.body) },
    });
    updateSender.run(senderSubjectId, m.id, senderSubjectId);
  }

  store.db
    .prepare(
      `INSERT OR REPLACE INTO attachments(id, account_id, source, item_id, thread_id, container_id, filename, mime_type, size_bytes, is_inline, is_downloaded, created_at)
       VALUES ('att-dmg-240', 'teams:tidewell:dirk', 'teams', 'm2', 'product-launch', 'product-launch', 'Tidewell-2.4.0-arm64.dmg', 'application/x-apple-diskimage', 44_040_192, 0, 1, ?)`,
    )
    .run(dayStart + 9 * 3_600_000 + 39 * 60_000);
  seedChatInboxRows(store, dayStart);
}
