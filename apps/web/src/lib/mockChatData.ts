import type { ChatChannel, ChatEntry, DirectMessageThread } from "./workspaceTypes.ts";

export const PORTRAITS = {
  annelie: "/avatars/annelie.jpg",
  sanne: "/avatars/sanne.jpg",
  thabo: "/avatars/thabo.jpg",
  daniel: "/avatars/daniel.jpg",
  joris: "/avatars/joris.jpg",
  ines: "/avatars/ines.jpg",
  kgomotso: "/avatars/kgomotso.jpg",
} as const;

export const TIDEWELL_CHANNELS: ReadonlyArray<ChatChannel> = [
  {
    id: "product-launch",
    name: "product-launch",
    unread: 2,
    topic: "macOS release train, notarization, and board deck prep",
  },
  {
    id: "architecture",
    name: "architecture",
    unread: 0,
    topic: "Local SQLite store, EventKit bridge, and socket protocol",
  },
  {
    id: "design-crit",
    name: "design-crit",
    unread: 0,
    topic: "One-Room tokens, calendar geometry, and keyboard flow",
  },
  {
    id: "release-ops",
    name: "release-ops",
    unread: 0,
    topic: "Signing certificates, DMG builds, and Homebrew cask",
  },
];

export const DIRECT_MESSAGES: ReadonlyArray<DirectMessageThread> = [
  {
    id: "dm-annelie",
    name: "Annelie Kruger",
    initials: "AK",
    tint: "a",
    avatarUrl: PORTRAITS.annelie,
    preview: "Let me know once slide 6 looks right",
    time: "Yesterday",
  },
  {
    id: "dm-thabo",
    name: "Thabo Mokoena",
    initials: "TM",
    tint: "c",
    avatarUrl: PORTRAITS.thabo,
    preview: "Notary ticket stapled cleanly",
    time: "Yesterday",
  },
  {
    id: "dm-joris",
    name: "Joris Verhoeven",
    initials: "JV",
    tint: "e",
    avatarUrl: PORTRAITS.joris,
    preview: "10:00 works for everyone if you prefer",
    time: "Fri",
  },
  {
    id: "dm-sanne",
    name: "Sanne Hoekstra",
    initials: "SH",
    tint: "b",
    avatarUrl: PORTRAITS.sanne,
    preview: "Pushed final copy edits for review",
    time: "Thu",
  },
  {
    id: "dm-ines",
    name: "Ines Carvalho",
    initials: "IC",
    tint: "f",
    avatarUrl: PORTRAITS.ines,
    preview: "Exported updated app icon sizes",
    time: "Wed",
  },
];

const LAUNCH_CHANNEL_MESSAGES: ReadonlyArray<ChatEntry> = [
  {
    id: "m1",
    author: "Annelie Kruger",
    initials: "AK",
    tint: "a",
    avatarUrl: PORTRAITS.annelie,
    time: "09:18",
    body: "Morning everyone. Sent the updated Q4 board deck to mail. Let me know once slide 6 looks right before Thursday.",
  },
  {
    id: "m2",
    author: "Thabo Mokoena",
    initials: "TM",
    tint: "c",
    avatarUrl: PORTRAITS.thabo,
    time: "09:39",
    body: "@Dirk notarized build is up for arm64. Cold launch measured at 180 ms and the background service sits at 44 MB RSS.",
    highlighted: true,
    replyCount: 2,
  },
  {
    id: "m3",
    author: "Joris Verhoeven",
    initials: "JV",
    tint: "e",
    avatarUrl: PORTRAITS.joris,
    time: "09:41",
    body: "Confirmed EventKit sync stayed quiet during sleep-wake testing. Ready for the 10:30 architecture sync whenever you are.",
  },
];

export const CHANNEL_MESSAGES: Record<string, ReadonlyArray<ChatEntry>> = {
  "product-launch": LAUNCH_CHANNEL_MESSAGES,
  architecture: [
    {
      id: "arch-1",
      author: "Joris Verhoeven",
      initials: "JV",
      tint: "e",
      avatarUrl: PORTRAITS.joris,
      time: "10:15",
      body: "Posted calendar benchmark notes from the EventKit observer. Cold reads stay under 4 ms across 18k events.",
    },
  ],
  "design-crit": [
    {
      id: "crit-1",
      author: "Ines Carvalho",
      initials: "IC",
      tint: "f",
      avatarUrl: PORTRAITS.ines,
      time: "08:12",
      body: "Updated Daylight and Cold Carbon contrast notes for the sidebar rail and compact calendar rows.",
    },
  ],
  "release-ops": [],
};

export const LAUNCH_THREAD_REPLIES: ReadonlyArray<ChatEntry> = [
  {
    id: "r1",
    author: "Ines Carvalho",
    initials: "IC",
    tint: "f",
    avatarUrl: PORTRAITS.ines,
    time: "09:40",
    body: "Checked the DMG icon and menu bar glyph on Retina and non-Retina displays. Both look razor sharp.",
  },
  {
    id: "r2",
    author: "Sanne Hoekstra",
    initials: "SH",
    tint: "b",
    avatarUrl: PORTRAITS.sanne,
    time: "09:43",
    body: "Release notes draft is ready whenever Dirk signs off on the build.",
  },
];
