import type { DatabaseSync } from "node:sqlite";

import type { AttachmentView, AvatarTint, HoverPeekView, InboxItemKind } from "@airdust/contracts";

import { type ChatSenderRow, readSenderAvatarUrl } from "./chatAvatars.ts";
import { DM_UNREAD_SQL } from "./ChatListQuery.ts";
import { queryInvitePeek } from "./InvitePeekQuery.ts";
import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

interface PeekInboxRow {
  readonly id: string;
  readonly account_id: string;
  readonly account_label: string;
  readonly kind: string;
  readonly thread_id: string;
  readonly channel_id: string | null;
  readonly draft_ref: string | null;
  readonly sender: string;
  readonly title: string;
  readonly snippet: string;
  readonly time_label: string;
  readonly initials: string | null;
  readonly tint: string | null;
  readonly avatar_url: string | null;
  readonly rev: number;
}

function buildChannelPeek(db: DatabaseSync, row: PeekInboxRow): HoverPeekView {
  const channelId = row.channel_id ?? "";
  const msgs = sqlAll<
    ChatSenderRow & {
      readonly sender_name: string;
      readonly sender_initials: string;
      readonly sender_tint: string;
      readonly snippet: string;
      readonly flags_mask: number;
      readonly reply_count: number;
    }
  >(
    db,
    `SELECT account_id, sender_subject_id, sender_name, sender_avatar_url, sender_initials, sender_tint,
            snippet, flags_mask, (flags_mask & 8) != 0 AS is_self, reply_count
     FROM items WHERE container_id = ? AND account_id = ? AND parent_item_id IS NULL
     ORDER BY created_at DESC LIMIT 2`,
    channelId,
    row.account_id,
  );
  const ch = sqlGet<{ readonly unread_count: number; readonly workspace_name: string }>(
    db,
    `SELECT IIF(c.kind = 'dm', ${DM_UNREAD_SQL}, c.unread_count) AS unread_count, c.workspace_name
     FROM containers c LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id WHERE c.id = ?`,
    channelId,
  );
  const att = sqlGet<{ readonly filename: string }>(
    db,
    `SELECT filename FROM attachments WHERE container_id = ? ORDER BY created_at DESC LIMIT 1`,
    channelId,
  );
  const replies = msgs.reduce((sum, m) => sum + m.reply_count, 0);
  return {
    inboxId: row.id,
    kind: "channel",
    rev: row.rev,
    headerLabel: `${ch?.workspace_name ?? row.account_label} · ${row.sender}`,
    timeLabel: row.time_label,
    title: row.title,
    unreadBadge:
      ch !== undefined && ch.unread_count > 0 ? `${String(ch.unread_count)} unread` : undefined,
    chatPreviewLines: msgs.reverse().map((m) => ({
      author: m.sender_name.split(" ")[0] ?? m.sender_name,
      avatarUrl: readSenderAvatarUrl(db, m),
      initials: m.sender_initials,
      tint: m.sender_tint as AvatarTint,
      body: m.snippet,
      highlighted: (m.flags_mask & 16) !== 0,
    })),
    footerMeta: [att?.filename, replies > 0 ? `${String(replies)} replies` : undefined]
      .filter((x) => x !== undefined)
      .join(" · "),
  };
}

function buildAgentPeek(db: DatabaseSync, row: PeekInboxRow): HoverPeekView {
  const draft = sqlGet<{
    readonly id: string;
    readonly draft_ref: string;
    readonly subject: string;
    readonly to_json: string;
    readonly closing_text: string;
    readonly attachments_json: string;
  }>(
    db,
    `SELECT id, draft_ref, subject, to_json, closing_text, attachments_json FROM drafts WHERE inbox_id = ?`,
    row.id,
  );
  const cites =
    draft === undefined
      ? 0
      : (sqlGet<{ readonly c: number }>(
          db,
          `SELECT count(*) AS c FROM draft_citations WHERE draft_id = ?`,
          draft.id,
        )?.c ?? 0);
  const atts = parseJsonSafe<Array<AttachmentView>>(draft?.attachments_json, []);
  const toList = parseJsonSafe<Array<{ readonly name: string }>>(draft?.to_json, []);
  return {
    inboxId: row.id,
    kind: "agent",
    rev: row.rev,
    headerLabel: "Agent draft · Ready to review",
    timeLabel: row.time_label,
    title: draft?.subject ?? row.title,
    subtitle: `To ${toList.map((r) => r.name).join(", ")}`,
    snippet: draft?.closing_text ?? row.snippet,
    draftRef: draft?.draft_ref ?? row.draft_ref ?? undefined,
    footerMeta: `${String(cites)} citations · ${String(atts.length)} attached`,
  };
}

/** Computes a live, principal-bound hover peek payload for any inbox item type (`01e`). */
export function queryHoverPeek(
  db: DatabaseSync,
  inboxId: string,
  clock: { readonly nowMs: number; readonly useUtc: boolean },
): HoverPeekView | undefined {
  const row = sqlGet<PeekInboxRow>(
    db,
    `SELECT id, account_id, account_label, kind, thread_id, channel_id, draft_ref,
            sender, title, snippet, time_label, initials, tint, avatar_url, rev
     FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  if (row === undefined) {
    return undefined;
  }
  if (row.kind === "calendar") {
    return queryInvitePeek(db, row, clock);
  }
  if (row.kind === "channel" && row.channel_id !== null) {
    return buildChannelPeek(db, row);
  }
  if (row.kind === "agent") {
    return buildAgentPeek(db, row);
  }
  const att = sqlGet<{ readonly filename: string; readonly size_bytes: number }>(
    db,
    `SELECT filename, size_bytes FROM attachments WHERE thread_id = ? AND account_id = ? LIMIT 1`,
    row.thread_id,
    row.account_id,
  );
  return {
    inboxId: row.id,
    kind: row.kind as InboxItemKind,
    rev: row.rev,
    headerLabel: `Email · ${row.account_label}`,
    timeLabel: row.time_label,
    title: row.title,
    senderName: row.sender,
    senderAvatar: row.avatar_url ?? undefined,
    senderInitials: row.initials ?? undefined,
    senderTint: (row.tint ?? undefined) as AvatarTint | undefined,
    snippet: row.snippet,
    attachmentSummary:
      att !== undefined ? `${att.filename} (${formatBytesLabel(att.size_bytes)})` : undefined,
  };
}
