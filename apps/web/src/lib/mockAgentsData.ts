import type { AgentConnection, SourceConfigMap, SourceStatusSummary } from "./workspaceTypes.ts";

export const INITIAL_AGENTS: ReadonlyArray<AgentConnection> = [
  {
    id: "inbox-assistant",
    name: "Inbox assistant",
    client: "Claude Desktop",
    summary: "Claude Desktop · 3 sources",
    lastActive: "09:42",
    approvedDate: "Approved with Touch ID · 2 Dec 2026",
    can: "Read enabled sources locally and prepare draft replies for your review",
    cannot: "Send messages on its own, change calendar events, or read private accounts",
    scopes: [
      {
        id: "sc-work-mail",
        primary: "dirk@tidewell.co",
        sourceKind: "Work mail",
        accessLabel: "Read & draft",
        enabled: true,
      },
      {
        id: "sc-teams",
        primary: "Tidewell",
        sourceKind: "Teams",
        accessLabel: "Read only",
        enabled: true,
      },
      {
        id: "sc-work-cal",
        primary: "Work",
        sourceKind: "Calendar",
        accessLabel: "Read only",
        enabled: true,
      },
      {
        id: "sc-personal-mail",
        primary: "dirk@stoffberg.dev",
        sourceKind: "Personal mail",
        accessLabel: "Private",
        enabled: false,
        privateLocked: true,
      },
    ],
    activity: [
      {
        id: "act-1",
        description: "Read 3 threads for “Annelie board deck” (Claude Desktop · 12 ms)",
        time: "09:42",
        targetSection: "inbox",
        targetInboxId: "mail-annelie",
      },
      {
        id: "act-2",
        description: "Prepared draft reply to Daniel Kessler (awaiting approval)",
        time: "08:52",
        targetSection: "inbox",
        targetInboxId: "draft-daniel",
      },
      {
        id: "act-3",
        description: "Read product-launch · 42 messages",
        time: "Yesterday",
        targetSection: "chats",
      },
    ],
  },
  {
    id: "research",
    name: "Research",
    client: "Codex",
    summary: "Codex · Wants Work calendar",
    statusBadge: "Review request",
    approvedDate: "Approved with Touch ID · 11 Dec 2026",
    can: "Search enabled work mail locally and cite message handles",
    cannot: "Draft replies, change calendar events, or read private accounts",
    scopes: [
      {
        id: "sc-r-mail",
        primary: "dirk@tidewell.co",
        sourceKind: "Work mail",
        accessLabel: "Read only",
        enabled: true,
      },
      {
        id: "sc-r-teams",
        primary: "Tidewell",
        sourceKind: "Teams",
        accessLabel: "Read only",
        enabled: true,
      },
      {
        id: "sc-r-cal",
        primary: "Work",
        sourceKind: "Calendar",
        accessLabel: "Requested",
        enabled: false,
        pendingRequest: true,
      },
      {
        id: "sc-r-personal",
        primary: "dirk@stoffberg.dev",
        sourceKind: "Personal mail",
        accessLabel: "Private",
        enabled: false,
        privateLocked: true,
      },
    ],
    activity: [
      {
        id: "act-r1",
        description: "Requested read-only access to Work calendar",
        time: "09:15",
        targetSection: "agents",
      },
    ],
  },
  {
    id: "calendar-helper",
    name: "Calendar helper",
    client: "Local MCP",
    summary: "No sources enabled",
    lastActive: "Paused",
    approvedDate: "Paused · 8 Dec 2026",
    can: "Check open slots across calendars you switch on",
    cannot: "Send invites or read mail and chat threads",
    scopes: [
      {
        id: "sc-c-cal",
        primary: "Work",
        sourceKind: "Calendar",
        accessLabel: "Read only",
        enabled: false,
      },
      {
        id: "sc-c-personal",
        primary: "dirk@stoffberg.dev",
        sourceKind: "Personal mail",
        accessLabel: "Private",
        enabled: false,
        privateLocked: true,
      },
    ],
    activity: [],
  },
];

export const INITIAL_SOURCES: ReadonlyArray<SourceStatusSummary> = [
  { id: "mail", name: "Apple Mail", summary: "2 accounts · Quiet mode on", configured: true },
  { id: "teams", name: "Microsoft Teams", summary: "Tidewell · 3 channels", configured: true },
  { id: "calendar", name: "Apple Calendar", summary: "3 calendars", configured: true },
  { id: "notes", name: "Apple Notes", summary: "Not configured", configured: false },
  { id: "reminders", name: "Apple Reminders", summary: "Not configured", configured: false },
  { id: "slack", name: "Slack", summary: "Not configured", configured: false },
];

export const INITIAL_SOURCE_CONFIGS: SourceConfigMap = {
  mail: {
    workEnabled: true,
    personalEnabled: true,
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
    granted: false,
    lists: { work: true, followups: true, personal: false },
    surfaceInInbox: true,
  },
  slack: {
    connected: false,
    channels: { dms: true, engineering: true, design: true, general: false },
    startMode: "zero",
    silenceBanners: true,
  },
};
