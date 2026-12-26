/** Static seed records for MAC-signed Agent connections, activity logs, and Agent Draft citations. */
export const AGENT_CONNECTIONS_SEED = [
  {
    id: "inbox-assistant",
    name: "Inbox assistant",
    client: "Claude Desktop",
    token: "tok-inbox-demo",
    accounts: ["mail:dirk@tidewell.co", "teams:tidewell:dirk", "calendar:work"],
    groups: '["read","write-drafts"]',
    lastActiveMinutesAgo: 1,
  },
  {
    id: "research",
    name: "Research",
    client: "Codex",
    token: "tok-research-demo",
    accounts: ["mail:dirk@tidewell.co", "teams:tidewell:dirk"],
    groups: '["read"]',
    lastActiveMinutesAgo: null,
  },
  {
    id: "calendar-helper",
    name: "Calendar helper",
    client: "Local MCP",
    token: "tok-cal-demo",
    accounts: [],
    groups: '["read"]',
    lastActiveMinutesAgo: null,
  },
] as const;

export const AGENT_ACTIVITY_SEED = [
  {
    id: "act-1",
    connId: "inbox-assistant",
    desc: "Read 3 threads for “Annelie board deck”",
    sec: "inbox",
    inb: "mail-501",
    ch: null,
    offMs: -60_000,
  },
  {
    id: "act-2",
    connId: "inbox-assistant",
    desc: "Prepared draft reply to Daniel Kessler (awaiting approval)",
    sec: "inbox",
    inb: "draft-daniel",
    ch: null,
    offMs: -120_000,
  },
  {
    id: "act-3",
    connId: "inbox-assistant",
    desc: "Read product-launch · 42 messages",
    sec: "chats",
    inb: null,
    ch: "product-launch",
    offMs: -86_400_000,
  },
] as const;
