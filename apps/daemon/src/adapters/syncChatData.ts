import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { CHANNELS_SEED, MEMBERS_SEED, WORKSPACE_ACCOUNTS_SEED } from "./chatAccountsSeed.ts";
import { CHAT_INBOX_SEED, CHAT_MESSAGES_SEED } from "./chatMessagesSeed.ts";

const DAY_MS = 86_400_000;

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
       unread_count = excluded.unread_count,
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
  const insMember = store.db.prepare(
    `INSERT OR REPLACE INTO identity_endpoints(
       account_id, source, subject_id, kind, value_norm, display_name, initials, tint, avatar_url, is_self, presence, presence_observed_at, dm_id
     ) VALUES ('teams:tidewell:dirk', 'teams', ?, 'mri', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insDm = store.db.prepare(
    `INSERT INTO containers(id, account_id, source, kind, external_id, workspace_name, name, topic, unread_count, member_count, is_included)
     VALUES (?, 'teams:tidewell:dirk', 'teams', 'dm', ?, 'Tidewell Teams', ?, ?, 0, 2, 1)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       topic = excluded.topic`,
  );
  for (const m of MEMBERS_SEED) {
    insMember.run(m.sub, m.email, m.name, m.init, m.tint, m.av, m.self, m.pres, nowMs, m.dm);
    if (m.dm !== null) {
      insDm.run(m.dm, m.dm, m.name, m.preview);
    }
  }
}

function seedChatInboxRows(store: StoreDb, dayStart: number): void {
  const insInbox = store.db.prepare(
    `INSERT OR REPLACE INTO inbox_items(
       id, account_id, account_label, source, kind, target_id, thread_id, channel_id,
       sender, title, snippet, time_label, group_label, arrived_at, state, unread, flagged
     ) VALUES (?, ?, ?, 'teams', 'channel', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of CHAT_INBOX_SEED) {
    const triage = sqlGet<{
      readonly state: string;
      readonly unread_override: number | null;
      readonly flagged_override: number | null;
    }>(
      store.db,
      `SELECT state, unread_override, flagged_override FROM local_triage_intent WHERE inbox_id = ?`,
      r.id,
    );
    insInbox.run(
      r.id,
      r.acc,
      r.label,
      r.ch,
      r.ch,
      r.ch,
      r.ch,
      r.title,
      r.title,
      r.time,
      r.group,
      dayStart + r.offsetMs,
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

  for (const m of CHAT_MESSAGES_SEED) {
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
      senderSubjectId: m.email,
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
      richIr: { text: m.body },
    });
  }

  store.db
    .prepare(
      `INSERT OR REPLACE INTO attachments(id, account_id, source, item_id, thread_id, container_id, filename, mime_type, size_bytes, is_inline, is_downloaded, created_at)
       VALUES ('att-dmg-240', 'teams:tidewell:dirk', 'teams', 'm2', 'product-launch', 'product-launch', 'Tidewell-2.4.0-arm64.dmg', 'application/x-apple-diskimage', 44_040_192, 0, 1, ?)`,
    )
    .run(dayStart + 9 * 3_600_000 + 39 * 60_000);
  seedChatInboxRows(store, dayStart);
}
