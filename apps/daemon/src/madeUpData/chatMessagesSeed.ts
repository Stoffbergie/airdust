/** Static seed data for local Teams and Slack channel messages and inbox preview rows. */
const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;

export interface ChatSeedMessage {
  readonly id: string;
  readonly ch: string;
  readonly parent?: string;
  readonly acc: string;
  readonly src: string;
  readonly sender: string;
  readonly email: string;
  readonly init: string;
  readonly tint: string;
  readonly av: string;
  readonly offsetMs: number;
  readonly body: string;
  readonly flags: number;
  readonly replies: number;
  readonly react: string;
}

export const CHAT_MESSAGES_SEED: ReadonlyArray<ChatSeedMessage> = [
  {
    id: "m1",
    ch: "product-launch",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Annelie Kruger",
    email: "annelie@tidewell.co",
    init: "AK",
    tint: "a",
    av: "/avatars/annelie.jpg",
    offsetMs: 9 * HOUR_MS + 18 * MIN_MS,
    body: "Morning everyone. Sent the updated Q4 board deck to mail. Let me know once slide 6 looks right before Thursday.",
    flags: 0,
    replies: 0,
    react: '[{"emoji":"👍","count":2,"meReacted":true}]',
  },
  {
    id: "m2",
    ch: "product-launch",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Thabo Mokoena",
    email: "thabo@tidewell.co",
    init: "TM",
    tint: "c",
    av: "/avatars/thabo.jpg",
    offsetMs: 9 * HOUR_MS + 39 * MIN_MS,
    body: "@Dirk notarized build is up for arm64. Cold launch measured at 180 ms and the background service sits at 44 MB RSS.",
    flags: 16,
    replies: 2,
    react: '[{"emoji":"🚀","count":3,"meReacted":true}]',
  },
  {
    id: "m3",
    ch: "product-launch",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Joris Verhoeven",
    email: "joris@tidewell.co",
    init: "JV",
    tint: "e",
    av: "/avatars/joris.jpg",
    offsetMs: 9 * HOUR_MS + 41 * MIN_MS,
    body: "Confirmed EventKit sync stayed quiet during sleep-wake testing. Ready for the 10:30 architecture sync whenever you are.",
    flags: 0,
    replies: 0,
    react: "[]",
  },
  {
    id: "r1",
    ch: "product-launch",
    parent: "m2",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Ines Carvalho",
    email: "ines@tidewell.co",
    init: "IC",
    tint: "f",
    av: "/avatars/ines.jpg",
    offsetMs: 9 * HOUR_MS + 40 * MIN_MS,
    body: "Checked the DMG icon and menu bar glyph on Retina and non-Retina displays. Both look razor sharp.",
    flags: 0,
    replies: 0,
    react: "[]",
  },
  {
    id: "r2",
    ch: "product-launch",
    parent: "m2",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Sanne Hoekstra",
    email: "sanne@tidewell.co",
    init: "SH",
    tint: "b",
    av: "/avatars/sanne.jpg",
    offsetMs: 9 * HOUR_MS + 43 * MIN_MS,
    body: "Release notes draft is ready whenever Dirk signs off on the build.",
    flags: 0,
    replies: 0,
    react: "[]",
  },
  {
    id: "arch-1",
    ch: "architecture",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Joris Verhoeven",
    email: "joris@tidewell.co",
    init: "JV",
    tint: "e",
    av: "/avatars/joris.jpg",
    offsetMs: -14 * HOUR_MS,
    body: "Posted calendar benchmark notes from the EventKit observer. Cold reads stay under 4 ms across 18k events.",
    flags: 0,
    replies: 0,
    react: "[]",
  },
  {
    id: "crit-1",
    ch: "design-crit",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Ines Carvalho",
    email: "ines@tidewell.co",
    init: "IC",
    tint: "f",
    av: "/avatars/ines.jpg",
    offsetMs: -39 * HOUR_MS,
    body: "Updated Daylight and Cold Carbon contrast notes for the sidebar rail and compact calendar rows.",
    flags: 0,
    replies: 0,
    react: "[]",
  },
  {
    id: "eng-1",
    ch: "slack-engineering",
    acc: "slack:acme:ws1:dirk",
    src: "slack",
    sender: "Thabo Mokoena",
    email: "thabo@acme-studio.co",
    init: "TM",
    tint: "c",
    av: "/avatars/thabo.jpg",
    offsetMs: 8 * HOUR_MS + 30 * MIN_MS,
    body: "Slack Desktop local session verified on both DMG and App Store builds.",
    flags: 0,
    replies: 0,
    react: '[{"emoji":"✅","count":2,"meReacted":false}]',
  },
  {
    id: "dm-a-1",
    ch: "dm-annelie",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Annelie Kruger",
    email: "annelie@tidewell.co",
    init: "AK",
    tint: "a",
    av: "/avatars/annelie.jpg",
    offsetMs: 9 * HOUR_MS + 25 * MIN_MS,
    body: "Let me know once slide 6 looks right before the dry run tomorrow.",
    flags: 0,
    replies: 0,
    react: "[]",
  },
  {
    id: "dm-t-1",
    ch: "dm-thabo",
    acc: "teams:tidewell:dirk",
    src: "teams",
    sender: "Thabo Mokoena",
    email: "thabo@tidewell.co",
    init: "TM",
    tint: "c",
    av: "/avatars/thabo.jpg",
    offsetMs: 9 * HOUR_MS + 35 * MIN_MS,
    body: "Notary ticket stapled cleanly on arm64 build 2.4.0.",
    flags: 0,
    replies: 0,
    react: "[]",
  },
];

/** The chats in the inbox, each with the message its row shows. */
export const CHAT_INBOX_SEED = [
  { messageId: "m2", label: "Tidewell Teams", time: "09:39", group: "Today", unread: 1 },
  { messageId: "arch-1", label: "Tidewell Teams", time: "10:00", group: "Yesterday", unread: 0 },
  { messageId: "crit-1", label: "Tidewell Teams", time: "09:00", group: "Sun 6 Dec", unread: 0 },
] as const;
