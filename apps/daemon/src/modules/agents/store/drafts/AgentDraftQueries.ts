import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import {
  type AccountId,
  type AccountSummary,
  type AdapterFreshness,
  type AgentDraftDetailView,
  type AttachmentView,
  type AvatarTint,
  type DraftCitationView,
  type DraftClaimView,
  MailProvider,
  type SourceConfigMap,
  type SourceKind,
} from "@airdust/contracts";

import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { isFirstChatRead } from "../../../chat/store/list/firstChatReads.ts";
import { readDraftReaction } from "../../../outbox/chat/agentReaction.ts";
import { readWritten } from "../../../outbox/writtenContent.ts";
import { describeDraftEvent } from "./draftEvent.ts";
import { describeFeedback, type FeedbackRow } from "./draftHearing.ts";
import { DRAFT_THREAD_SQL } from "./draftPlace.ts";

const isMailProvider = Schema.is(MailProvider);

/** Default source config matching the Airdust onboarding/settings spec. */
const DEFAULT_SOURCE_CONFIGS: SourceConfigMap = {
  mail: {
    workEnabled: true,
    personalEnabled: true,
    workLabel: "Work",
    personalLabel: "Personal",
    startMode: "unread",
    hideDock: true,
    silenceBanners: true,
  },
  teams: {
    channels: { dms: true, launch: true, arch: true, crit: true, ops: false },
    startMode: "unread",
    silenceBanners: true,
  },
  calendar: {
    granted: true,
    cals: { work: true, personal: true, teams: true },
    mirrorBusy: false,
  },
  notes: {
    folders: { work: true, meetings: true, personal: false },
    placement: "search",
  },
  reminders: {
    granted: true,
    lists: { work: true, followups: true, personal: false },
    surfaceInInbox: true,
  },
  slack: {
    connected: true,
    channels: { dms: true, engineering: true, design: true, general: false },
    startMode: "unread",
    silenceBanners: true,
  },
  whatsapp: {
    channels: { dms: true },
    startMode: "unread",
  },
};

function mergeSourceSection<T extends Record<string, unknown>>(defaults: T, raw: unknown): T {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return defaults;
  }
  return { ...defaults, ...(raw as Partial<T>) };
}

/** Reads persisted source configuration from SQLite, safely merged over defaults. */
export function querySourceConfigs(db: DatabaseSync): SourceConfigMap {
  const row = sqlGet<{ readonly config_json: string }>(
    db,
    `SELECT config_json FROM source_settings WHERE id = 'default'`,
  );
  const parsed = parseJsonSafe<Partial<SourceConfigMap>>(row?.config_json, {});
  return {
    mail: mergeSourceSection(DEFAULT_SOURCE_CONFIGS.mail, parsed.mail),
    teams: {
      ...mergeSourceSection(DEFAULT_SOURCE_CONFIGS.teams, parsed.teams),
      channels: mergeSourceSection(DEFAULT_SOURCE_CONFIGS.teams.channels, parsed.teams?.channels),
    },
    calendar: {
      ...mergeSourceSection(DEFAULT_SOURCE_CONFIGS.calendar, parsed.calendar),
      cals: mergeSourceSection(DEFAULT_SOURCE_CONFIGS.calendar.cals, parsed.calendar?.cals),
    },
    notes: {
      ...mergeSourceSection(DEFAULT_SOURCE_CONFIGS.notes, parsed.notes),
      folders: mergeSourceSection(DEFAULT_SOURCE_CONFIGS.notes.folders, parsed.notes?.folders),
    },
    reminders: {
      ...mergeSourceSection(DEFAULT_SOURCE_CONFIGS.reminders, parsed.reminders),
      lists: mergeSourceSection(DEFAULT_SOURCE_CONFIGS.reminders.lists, parsed.reminders?.lists),
    },
    slack: {
      ...mergeSourceSection(DEFAULT_SOURCE_CONFIGS.slack, parsed.slack),
      channels: mergeSourceSection(DEFAULT_SOURCE_CONFIGS.slack.channels, parsed.slack?.channels),
    },
    whatsapp: {
      ...mergeSourceSection(DEFAULT_SOURCE_CONFIGS.whatsapp, parsed.whatsapp),
      channels: mergeSourceSection(
        DEFAULT_SOURCE_CONFIGS.whatsapp.channels,
        parsed.whatsapp?.channels,
      ),
    },
  };
}

function countMessagesSoFar(db: DatabaseSync, accountId: string): number {
  const row = sqlGet<{ readonly count: number }>(
    db,
    `SELECT count(*) AS count FROM items WHERE account_id = ?`,
    accountId,
  );
  return row?.count ?? 0;
}

/** Reads all synced accounts. Counts messages only for one that is being read for the first time. */
export function queryAccounts(db: DatabaseSync): Array<AccountSummary> {
  const rows = sqlAll<{
    readonly seq: number;
    readonly id: string;
    readonly source: string;
    readonly display_name: string;
    readonly label: string;
    readonly address: string;
    readonly is_personal: number;
    readonly freshness: string;
    readonly enabled: number;
    readonly meta_json: string;
  }>(
    db,
    `SELECT a.seq, a.id, a.source, a.display_name, a.label, a.address, a.is_personal, a.freshness, a.enabled, a.meta_json FROM accounts a ORDER BY a.seq ASC`,
  );
  return rows.map((r) => {
    const meta = parseJsonSafe<Record<string, unknown>>(r.meta_json, {});
    const rawColor = meta["color"];
    const rawIcon = meta["icon"];
    const rawProvider = meta["mailProvider"];
    const isBeingRead = r.enabled === 1 && r.freshness === "unavailable" && isFirstChatRead(r.id);
    return {
      seq: r.seq,
      id: r.id as AccountId,
      source: r.source as SourceKind,
      displayName: r.display_name,
      label: r.label,
      address: r.address,
      isPersonal: r.is_personal === 1,
      freshness: r.freshness as AdapterFreshness,
      enabled: r.enabled === 1,
      messagesSoFar: isBeingRead ? countMessagesSoFar(db, r.id) : undefined,
      color:
        r.source === "calendar" && typeof rawColor === "string" && rawColor.startsWith("#")
          ? rawColor
          : undefined,
      readOnly: meta["readOnly"] === true ? true : undefined,
      icon: typeof rawIcon === "string" && rawIcon.length > 0 ? rawIcon : undefined,
      mailProvider: isMailProvider(rawProvider) ? rawProvider : undefined,
    };
  });
}

function queryDraftCitations(db: DatabaseSync, draftId: string): Array<DraftCitationView> {
  const citeRows = sqlAll<{
    readonly citation_index: number;
    readonly target_handle: string;
    readonly source: string;
    readonly source_label: string;
    readonly author_name: string;
    readonly author_avatar: string | null;
    readonly author_initials: string;
    readonly author_tint: string;
    readonly channel_id: string | null;
    readonly time_label: string;
    readonly title: string;
    readonly quote: string;
    readonly highlight_text: string;
    readonly target_section: string;
    readonly target_inbox_id: string | null;
    readonly source_rev: number;
  }>(db, `SELECT * FROM draft_citations WHERE draft_id = ? ORDER BY citation_index ASC`, draftId);
  return citeRows.map((c) => ({
    index: c.citation_index,
    targetHandle: c.target_handle,
    source: c.source as SourceKind,
    sourceLabel: c.source_label,
    authorName: c.author_name,
    authorAvatar: c.author_avatar ?? undefined,
    authorInitials: c.author_initials,
    authorTint: c.author_tint as AvatarTint,
    channelId: c.channel_id ?? undefined,
    time: c.time_label,
    title: c.title,
    quote: c.quote,
    highlightText: c.highlight_text,
    targetSection: c.target_section as DraftCitationView["targetSection"],
    targetInboxId: c.target_inbox_id ?? undefined,
    sourceRev: c.source_rev,
  }));
}

/** SQL for whether the connection that wrote draft `d` has no access any more. */
export const IS_WRITER_REVOKED = `(d.agent_id != 'local-user' AND NOT EXISTS (
  SELECT 1 FROM connections c WHERE c.id = d.agent_id AND c.revoked = 0
))`;

interface DraftQueryRow extends FeedbackRow {
  readonly id: string;
  readonly inbox_id: string;
  readonly draft_ref: string;
  readonly kind: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly agent_id: string;
  readonly agent_name: string;
  readonly agent_client: string;
  readonly is_agent_revoked: number;
  readonly created_time: string;
  readonly created_at: number;
  readonly is_waiting: number;
  readonly subject: string;
  readonly channel_id: string | null;
  readonly channel_name: string | null;
  readonly to_json: string;
  readonly cc_json: string;
  readonly parent_context_json: string | null;
  readonly reply_json: string | null;
  readonly body_paragraphs_json: string;
  readonly closing_text: string;
  readonly closing_written_json: string | null;
  readonly with_signature: number | null;
  readonly claims_json: string;
  readonly attachments_json: string;
  readonly agent_edits: number;
  readonly event_json: string | null;
  readonly thread_parent_id: string | null;
}

/** Lists the files of a draft the way those of a message are listed. */
function readDraftFiles(json: string): Array<AttachmentView> {
  return parseJsonSafe<Array<AttachmentView>>(json, []).map((file) => ({
    ...file,
    sizeLabel: formatBytesLabel(file.sizeBytes),
    isInline: false,
    isDownloaded: true,
  }));
}

/** Reads pending agent drafts along with resolved cross-source citations (`04`, `04b`, `04c`). */
export function queryDrafts(db: DatabaseSync): Array<AgentDraftDetailView> {
  const rows = sqlAll<DraftQueryRow>(
    db,
    `SELECT d.*, ${IS_WRITER_REVOKED} AS is_agent_revoked,
            ${DRAFT_THREAD_SQL} AS thread_parent_id,
            CASE
              WHEN i.arrived_at IS NOT NULL AND i.arrived_at < d.updated_at THEN i.arrived_at
              ELSE d.updated_at
            END AS created_at,
            CASE
              WHEN i.state IN ('open', 'snoozed') AND a.enabled = 1
                AND (c.id IS NULL OR c.is_included = 1) THEN 1
              ELSE 0
            END AS is_waiting
     FROM drafts d
     LEFT JOIN inbox_items i ON i.id = d.inbox_id
     LEFT JOIN accounts a ON a.id = d.account_id
     LEFT JOIN containers c
       ON c.id = COALESCE(i.channel_id, d.channel_id) AND c.account_id = d.account_id
     WHERE d.state = 'pending_review' AND (i.id IS NULL OR i.state NOT IN ('deleted', 'held'))
     ORDER BY d.updated_at DESC`,
  );

  return rows.map((r) => ({
    id: r.id,
    inboxId: r.inbox_id,
    draftRef: r.draft_ref,
    kind: r.kind as AgentDraftDetailView["kind"],
    event: describeDraftEvent(db, r),
    accountId: r.account_id,
    accountAddress: r.account_address,
    agentId: r.agent_id,
    agentName: r.agent_name,
    agentClient: r.agent_client,
    isAgentRevoked: r.is_agent_revoked === 1,
    createdTime: r.created_time,
    createdAt: r.created_at,
    isWaiting: r.is_waiting === 1,
    subject: r.subject,
    channelId: r.channel_id ?? undefined,
    channelName: r.channel_name ?? undefined,
    threadParentId: r.thread_parent_id ?? undefined,
    toRecipients: parseJsonSafe<AgentDraftDetailView["toRecipients"]>(r.to_json, []),
    ccRecipients: parseJsonSafe<AgentDraftDetailView["ccRecipients"]>(r.cc_json, []),
    parentContext: parseJsonSafe<AgentDraftDetailView["parentContext"]>(
      r.parent_context_json,
      undefined,
    ),
    reaction: readDraftReaction(r.reply_json),
    bodyParagraphs: parseJsonSafe<Array<string>>(r.body_paragraphs_json, []),
    closingText: r.closing_text,
    closingWritten: readWritten(parseJsonSafe(r.closing_written_json, undefined)),
    withSignature: r.with_signature === null ? undefined : r.with_signature === 1,
    claims: parseJsonSafe<Array<DraftClaimView>>(r.claims_json, []),
    citations: queryDraftCitations(db, r.id),
    attachments: readDraftFiles(r.attachments_json),
    agentEdits: r.agent_edits,
    ...describeFeedback(r),
  }));
}
