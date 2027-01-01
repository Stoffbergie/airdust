import { WROTE_A_DRAFT } from "../modules/agents/store/AgentActivity.ts";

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
    title: "Q4 board deck: runway table updated",
    desc: "Read 2 mails",
    account: "mail:dirk@tidewell.co",
    sec: "inbox",
    inb: "mail-501",
    ch: null,
    offMs: -60_000,
  },
  {
    id: "act-2",
    connId: "inbox-assistant",
    title: "Contract renewal redlines · §4.2",
    desc: WROTE_A_DRAFT,
    account: "mail:dirk@tidewell.co",
    sec: "inbox",
    inb: "draft-daniel",
    ch: null,
    offMs: -120_000,
  },
  {
    id: "act-3",
    connId: "inbox-assistant",
    title: "product-launch",
    desc: "Read 42 messages",
    account: "teams:tidewell:dirk",
    sec: "chats",
    inb: null,
    ch: "product-launch",
    offMs: -86_400_000,
  },
] as const;
