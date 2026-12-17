import type { DatabaseSync } from "node:sqlite";

import type {
  AccountId,
  AccountSummary,
  AdapterFreshness,
  AgentActivityView,
  AgentConnectionView,
  AgentDraftDetailView,
  AgentScopeView,
  AttachmentView,
  AvatarTint,
  DraftCitationView,
  DraftClaimView,
  SourceConfigMap,
  SourceKind,
} from "@airdust/contracts";

import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

/** Default source config matching the Airdust onboarding/settings spec. */
const DEFAULT_SOURCE_CONFIGS: SourceConfigMap = {
  mail: {
    workEnabled: true,
    personalEnabled: true,
    workLabel: "Work",
    personalLabel: "Personal",
    startMode: "zero",
    hideDock: true,
    silenceBanners: true,
  },
  teams: {
    channels: { dms: true, launch: true, arch: true, crit: true, ops: false },
    startMode: "zero",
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
    startMode: "zero",
    silenceBanners: true,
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
  };
}

/** Reads all synced accounts along with indexed item counts. */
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
    readonly cnt: number;
  }>(
    db,
    `SELECT a.seq, a.id, a.source, a.display_name, a.label, a.address, a.is_personal, a.freshness, a.enabled, a.meta_json, (SELECT count(*) FROM items i WHERE i.account_id = a.id) AS cnt FROM accounts a ORDER BY a.seq ASC`,
  );
  return rows.map((r) => {
    const meta = parseJsonSafe<Record<string, unknown>>(r.meta_json, {});
    const rawColor = meta["color"];
    const rawIcon = meta["icon"];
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
      indexedCount: r.cnt,
      color:
        r.source === "calendar" && typeof rawColor === "string" && rawColor.startsWith("#")
          ? rawColor
          : undefined,
      icon: typeof rawIcon === "string" && rawIcon.length > 0 ? rawIcon : undefined,
    };
  });
}

function summarizeAgentStatus(
  client: string,
  revoked: boolean,
  scopes: ReadonlyArray<AgentScopeView>,
): string {
  if (revoked) {
    return "Access revoked";
  }
  const pendingScope = scopes.find((s) => s.pendingRequest === true);
  if (pendingScope !== undefined) {
    return `${client} · Wants ${pendingScope.primary}`;
  }
  const enabledCount = scopes.filter((s) => s.enabled && s.privateLocked !== true).length;
  if (enabledCount === 0) {
    return "No sources enabled";
  }
  return `${client} · ${String(enabledCount)} ${enabledCount === 1 ? "source" : "sources"}`;
}

function queryAgentActivity(db: DatabaseSync, connectionId: string): Array<AgentActivityView> {
  const actRows = sqlAll<{
    readonly id: string;
    readonly description: string;
    readonly time_label: string;
    readonly duration_ms: number | null;
    readonly target_section: string;
    readonly target_inbox_id: string | null;
    readonly target_channel_id: string | null;
  }>(
    db,
    `SELECT id, description, time_label, duration_ms, target_section, target_inbox_id, target_channel_id
     FROM activity_log WHERE connection_id = ? ORDER BY created_at DESC LIMIT 12`,
    connectionId,
  );
  return actRows.map((a) => ({
    id: a.id,
    description: a.description,
    time: a.time_label,
    durationMs: a.duration_ms ?? undefined,
    targetSection: a.target_section as AgentActivityView["targetSection"],
    targetInboxId: a.target_inbox_id ?? undefined,
    targetChannelId: a.target_channel_id ?? undefined,
  }));
}

/** Reads MAC-signed agent connections and their recent audit trail. */
export function queryAgents(db: DatabaseSync): Array<AgentConnectionView> {
  const rows = sqlAll<{
    readonly id: string;
    readonly name: string;
    readonly client: string;
    readonly scopes_json: string;
    readonly status_badge: string | null;
    readonly last_active: string | null;
    readonly revoked: number;
    readonly auth_generation: number;
    readonly approved_date: string;
    readonly can_text: string;
    readonly cannot_text: string;
  }>(
    db,
    `SELECT id, name, client, scopes_json, status_badge, last_active, revoked, auth_generation,
            approved_date, can_text, cannot_text
     FROM connections ORDER BY created_at DESC`,
  );

  return rows.map((r) => {
    const scopes = parseJsonSafe<Array<AgentScopeView>>(r.scopes_json, []);
    return {
      id: r.id,
      name: r.name,
      client: r.client,
      summary: summarizeAgentStatus(r.client, r.revoked === 1, scopes),
      statusBadge: r.status_badge ?? undefined,
      lastActive: r.last_active ?? undefined,
      revoked: r.revoked === 1,
      authGeneration: r.auth_generation,
      approvedDate: r.approved_date,
      can: r.can_text,
      cannot: r.cannot_text,
      scopes,
      activity: queryAgentActivity(db, r.id),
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

/** Reads pending agent drafts along with resolved cross-source citations (`04`, `04b`, `04c`). */
export function queryDrafts(db: DatabaseSync): Array<AgentDraftDetailView> {
  const rows = sqlAll<{
    readonly id: string;
    readonly inbox_id: string;
    readonly draft_ref: string;
    readonly kind: string;
    readonly account_id: string;
    readonly account_address: string;
    readonly agent_id: string;
    readonly agent_name: string;
    readonly agent_client: string;
    readonly created_time: string;
    readonly subject: string;
    readonly channel_id: string | null;
    readonly channel_name: string | null;
    readonly to_json: string;
    readonly cc_json: string;
    readonly parent_context_json: string | null;
    readonly body_paragraphs_json: string;
    readonly closing_text: string;
    readonly claims_json: string;
    readonly attachments_json: string;
  }>(db, `SELECT * FROM drafts WHERE state = 'pending_review' ORDER BY updated_at DESC`);

  return rows.map((r) => ({
    id: r.id,
    inboxId: r.inbox_id,
    draftRef: r.draft_ref,
    kind: r.kind as "mail" | "chat",
    accountId: r.account_id,
    accountAddress: r.account_address,
    agentId: r.agent_id,
    agentName: r.agent_name,
    agentClient: r.agent_client,
    createdTime: r.created_time,
    subject: r.subject,
    channelId: r.channel_id ?? undefined,
    channelName: r.channel_name ?? undefined,
    toRecipients: parseJsonSafe<AgentDraftDetailView["toRecipients"]>(r.to_json, []),
    ccRecipients: parseJsonSafe<AgentDraftDetailView["ccRecipients"]>(r.cc_json, []),
    parentContext: parseJsonSafe<AgentDraftDetailView["parentContext"]>(
      r.parent_context_json,
      undefined,
    ),
    bodyParagraphs: parseJsonSafe<Array<string>>(r.body_paragraphs_json, []),
    closingText: r.closing_text,
    claims: parseJsonSafe<Array<DraftClaimView>>(r.claims_json, []),
    citations: queryDraftCitations(db, r.id),
    attachments: parseJsonSafe<Array<AttachmentView>>(r.attachments_json, []),
  }));
}
