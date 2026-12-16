// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AttachmentView,
  AvatarTint,
  HoverPeekView,
  InboxItemKind,
  SnoozeContextView,
} from "@airdust/contracts";
import { findOpenSlotHour } from "@airdust/shared/calendarLayout";

import { queryRsvpHorizon } from "./CalendarHorizonQuery.ts";
import { queryCalendarEvents } from "./CalendarQueries.ts";
import {
  DAY_MS,
  formatBytesLabel,
  formatHour,
  parseJsonSafe,
  sqlAll,
  sqlGet,
} from "./queryRows.ts";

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
  const msgs = sqlAll<{
    readonly sender_name: string;
    readonly sender_avatar_url: string | null;
    readonly sender_initials: string;
    readonly sender_tint: string;
    readonly snippet: string;
    readonly flags_mask: number;
    readonly reply_count: number;
  }>(
    db,
    `SELECT sender_name, sender_avatar_url, sender_initials, sender_tint, snippet, flags_mask, reply_count
     FROM items WHERE container_id = ? AND account_id = ? AND parent_item_id IS NULL
     ORDER BY created_at DESC LIMIT 2`,
    channelId,
    row.account_id,
  );
  const ch = sqlGet<{ readonly unread_count: number; readonly workspace_name: string }>(
    db,
    `SELECT unread_count, workspace_name FROM containers WHERE id = ?`,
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
      avatarUrl: m.sender_avatar_url ?? undefined,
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

function buildCalendarPeek(db: DatabaseSync, row: PeekInboxRow, nowMs: number): HoverPeekView {
  const horizon = queryRsvpHorizon(db, row.id, nowMs);
  return {
    inboxId: row.id,
    kind: "calendar",
    rev: row.rev,
    headerLabel: "Calendar invite",
    timeLabel: row.time_label,
    title: row.sender,
    subtitle: horizon?.subtitle ?? row.title,
    overlapLabel: horizon?.overlapBannerTitle,
    openSlotLabel: horizon?.suggestedSlot?.label,
    horizonBlocks: horizon?.laneBlocks.map((b) => ({
      title: b.title,
      startHour: b.startHour,
      durationMinutes: b.durationMinutes,
      lane: b.isTarget ? "primary" : "conflict",
      calendarTone: b.calendarTone,
    })),
  };
}

/** Computes a live, principal-bound hover peek payload for any inbox item type (`01e`). */
export function queryHoverPeek(
  db: DatabaseSync,
  inboxId: string,
  nowMs: number,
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
    return buildCalendarPeek(db, row, nowMs);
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

interface SnoozePresetOpts {
  readonly dayStart: number;
  readonly todayDay: number;
  readonly nextFreeHour: number | undefined;
  readonly nowMs: number;
}

function buildTodayPresets(
  events: ReturnType<typeof queryCalendarEvents>,
  { dayStart, todayDay, nextFreeHour, nowMs }: SnoozePresetOpts,
) {
  const todayEvents = events.filter((ev) => ev.dayOfMonth === todayDay && !ev.isAllDay);
  const personal = todayEvents.find((ev) => ev.calendarId === "personal" && ev.endAt > nowMs);
  const afternoon = todayEvents.find(
    (ev) => ev.startHour >= 13 && ev.calendarId !== "personal" && ev.startAt - 15 * 60_000 > nowMs,
  );
  const endOfDayWake =
    dayStart + 17 * 3_600_000 > nowMs
      ? dayStart + 17 * 3_600_000
      : dayStart + DAY_MS + 17 * 3_600_000;
  const laterWake = Math.max(nowMs + 30 * 60_000, dayStart + (nextFreeHour ?? 14) * 3_600_000);
  const first =
    personal !== undefined
      ? {
          id: "after-personal",
          label: `After ${personal.title}`,
          detail: formatHour(personal.startHour + personal.durationMinutes / 60),
          wakeAt: personal.endAt,
          eventRef: personal.id,
        }
      : {
          id: "later-today",
          label: "Later today",
          detail: formatHour(nextFreeHour ?? 14),
          wakeAt: laterWake,
        };
  const second =
    afternoon !== undefined
      ? {
          id: "before-afternoon",
          label: `Before ${afternoon.title}`,
          detail: formatHour(afternoon.startHour - 0.25),
          wakeAt: afternoon.startAt - 15 * 60_000,
          eventRef: afternoon.id,
        }
      : { id: "end-of-day", label: "End of day", detail: "17:00", wakeAt: endOfDayWake };
  return [first, second];
}

function buildSnoozePresets(
  events: ReturnType<typeof queryCalendarEvents>,
  opts: SnoozePresetOpts,
) {
  const { dayStart, todayDay, nowMs } = opts;
  const later = events.find(
    (ev) =>
      ev.dayOfMonth > todayDay && ev.calendarId === "work" && ev.startAt - 150 * 60_000 > nowMs,
  );
  const raw = [
    ...buildTodayPresets(events, opts),
    {
      id: "tomorrow-morning",
      label: "Tomorrow morning",
      detail: "09:00",
      wakeAt: dayStart + DAY_MS + 9 * 3_600_000,
    },
    ...(later !== undefined
      ? [
          {
            id: "before-upcoming",
            label: `Before ${later.title}`,
            detail: `${later.dayLabel} ${formatHour(Math.max(8.5, later.startHour - 2.5))}`,
            wakeAt: later.startAt - 150 * 60_000,
            eventRef: later.id,
          },
        ]
      : []),
  ];
  return raw.filter((p) => p.wakeAt > nowMs);
}

/** Computes live calendar-aware snooze bar and event-anchored presets (`01d`, `11`). */
export function querySnoozeContext(db: DatabaseSync, nowMs: number): SnoozeContextView {
  const dayStart = nowMs - (nowMs % DAY_MS);
  const events = queryCalendarEvents(db, {
    rangeStartMs: dayStart,
    rangeEndMs: dayStart + 4 * DAY_MS,
    nowMs,
  });
  const todayDay = new Date(nowMs).getUTCDate();
  const todayEvents = events.filter((ev) => ev.dayOfMonth === todayDay && !ev.isAllDay);
  const busyBlocks = todayEvents
    .filter((ev) => ev.startHour + ev.durationMinutes / 60 > 10 && ev.startHour < 16)
    .map((ev) => ({
      title: ev.title,
      startHour: ev.startHour,
      durationMinutes: ev.durationMinutes,
      calendarTone: ev.calendarId,
    }));
  const nextFreeHour = findOpenSlotHour({
    busy: todayEvents,
    durationMinutes: 30,
    windowStartHour: 10,
    windowEndHour: 17,
  });
  return {
    nextFreeLabel: `Free at ${formatHour(nextFreeHour ?? 11.75)}`,
    windowStartHour: 10,
    windowEndHour: 16,
    busyBlocks,
    presets: buildSnoozePresets(events, { dayStart, todayDay, nextFreeHour, nowMs }),
  };
}
