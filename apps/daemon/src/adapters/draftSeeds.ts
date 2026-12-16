/** Static seed records for Agent Draft bodies and source citations. */
export const DRAFT_CITATIONS_SEED = [
  {
    draftId: "dr-dk42",
    idx: 1,
    handle: "airdust:mail/mail-502",
    acc: "mail:dirk@tidewell.co",
    src: "mail",
    lbl: "Email",
    author: "Daniel Kessler",
    av: "/avatars/daniel.jpg",
    init: "DK",
    tint: "d",
    ch: null,
    time: "Yesterday 17:04",
    title: "Contract renewal redlines · §4.2",
    quote:
      "We reviewed §4.2 and moved the mutual termination notice to 30 days with the 5% annual renewal cap preserved.",
    hi: "mutual termination notice to 30 days",
    sec: "inbox",
    inb: "mail-502",
  },
  {
    draftId: "dr-dk42",
    idx: 2,
    handle: "airdust:note/note-board-prep",
    acc: "notes:icloud",
    src: "notes",
    lbl: "Apple Notes",
    author: "Meeting notes",
    av: null,
    init: "MN",
    tint: "b",
    ch: null,
    time: "Today",
    title: "Q4 Board Deck Talking Points",
    quote: "Confirm §4.2 renewal redlines with Daniel Kessler before Thursday.",
    hi: "§4.2 renewal redlines",
    sec: "inbox",
    inb: "mail-501",
  },
  {
    draftId: "dr-ch09",
    idx: 1,
    handle: "airdust:chat/product-launch/m2",
    acc: "teams:tidewell:dirk",
    src: "teams",
    lbl: "Tidewell Teams",
    author: "Thabo Mokoena",
    av: "/avatars/thabo.jpg",
    init: "TM",
    tint: "c",
    ch: "product-launch",
    time: "Today 09:39",
    title: "#product-launch",
    quote:
      "@Dirk notarized build is up for arm64. Cold launch measured at 180 ms and the background service sits at 44 MB RSS.",
    hi: "180 ms and the background service sits at 44 MB RSS",
    sec: "chats",
    inb: null,
  },
] as const;

export const MAIL_DRAFT_SEED_JSON = {
  to: JSON.stringify([
    {
      name: "Daniel Kessler",
      email: "daniel@kessler-legal.co",
      initials: "DK",
      tint: "d",
      avatarUrl: "/avatars/daniel.jpg",
      knownCorrespondent: true,
    },
  ]),
  cc: JSON.stringify([
    {
      name: "Sanne Hoekstra",
      email: "sanne@tidewell.co",
      initials: "SH",
      tint: "b",
      avatarUrl: "/avatars/sanne.jpg",
      knownCorrespondent: true,
    },
  ]),
  parent: JSON.stringify({
    author: "Daniel Kessler",
    recipientsLine: "to you, Sanne · Yesterday 17:04",
    time: "Yesterday 17:04",
    initials: "DK",
    tint: "d",
    avatarUrl: "/avatars/daniel.jpg",
    excerpt:
      "We reviewed §4.2 and moved the mutual termination notice to 30 days with the 5% annual renewal cap preserved.",
  }),
  body: JSON.stringify([
    "Hi Daniel,\n\nThanks for turning the redlines around quickly. Both the 30-day mutual notice window [1] and the 5% annual cap match what we aligned on internally [2].",
  ]),
  claims: JSON.stringify([
    {
      id: "claim-1",
      sentence: "Our legal review also confirmed the 90-day data retention addendum is included.",
      reason: "Unverified against cited local sources — remove or verify before approving.",
      removed: false,
    },
  ]),
  attachments: JSON.stringify([
    {
      id: "att-redlines",
      name: "Tidewell-Renewal-Redlines-v3.pdf",
      mimeType: "application/pdf",
      sizeBytes: 420_000,
      sizeLabel: "410 KB",
      isInline: false,
      isDownloaded: true,
    },
  ]),
} as const;

export const CHAT_DRAFT_SEED_JSON = {
  parent: JSON.stringify({
    author: "Thabo Mokoena",
    recipientsLine: "#product-launch · Today 09:39",
    time: "Today 09:39",
    initials: "TM",
    tint: "c",
    avatarUrl: "/avatars/thabo.jpg",
    excerpt:
      "@Dirk notarized build is up for arm64. Cold launch measured at 180 ms and the background service sits at 44 MB RSS.",
  }),
  body: JSON.stringify([
    "Looks great @Thabo — 180 ms cold start and 44 MB RSS beat our budget [1].",
  ]),
} as const;
