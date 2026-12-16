/** Mail envelope fixture seed used to materialize real on-disk `Envelope Index` + `.emlx` files. */
export interface MailFixtureSeed {
  readonly rowId: number;
  readonly convId: number;
  readonly mb: number;
  readonly acc: string;
  readonly sender: string;
  readonly email: string;
  readonly to: string;
  readonly cc?: string | undefined;
  readonly subject: string;
  readonly summary: string;
  readonly body: string;
  readonly tsOffsetMs: number;
  readonly read: number;
  readonly flagged: number;
  readonly att?:
    | { readonly filename: string; readonly mimeType: string; readonly content: string }
    | undefined;
}

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;

/** Static Apple Mail fixture records with day-relative offsets. */
export const MAIL_FIXTURE_SEEDS: ReadonlyArray<MailFixtureSeed> = [
  {
    rowId: 1000,
    convId: 501,
    mb: 1,
    acc: "dirk@tidewell.co",
    sender: "Dirk Beukes",
    email: "dirk@tidewell.co",
    to: "Annelie Kruger <annelie@tidewell.co>, Sanne Hoekstra <sanne@tidewell.co>",
    subject: "Q4 board deck: runway table updated",
    summary: "Can we refresh slide 6 with the Q4 burn actuals before Thursday's dry run?",
    body: "Hi Annelie,\n\nCan we refresh slide 6 with the Q4 burn actuals before Thursday's board dry run? I want to double-check the hiring buffer.",
    tsOffsetMs: 8 * HOUR_MS + 15 * MIN_MS,
    read: 1,
    flagged: 0,
  },
  {
    rowId: 1001,
    convId: 501,
    mb: 1,
    acc: "dirk@tidewell.co",
    sender: "Annelie Kruger",
    email: "annelie@tidewell.co",
    to: "Dirk Beukes <dirk@tidewell.co>, Sanne Hoekstra <sanne@tidewell.co>",
    cc: "Joris Verhoeven <joris@tidewell.co>",
    subject: "Q4 board deck: runway table updated",
    summary: "Updated slide 6 runway table (22.4 months runway) and attached Q4-board-deck-v4.pdf.",
    body: "Morning Dirk,\n\nI updated slide 6 with the closed November numbers. Runway now sits at 22.4 months including the arm64 contractor line.\n\nLet me know if slide 6 and slide 9 look clean before tomorrow's dry run.\n\n> Can we refresh slide 6 with the Q4 burn actuals?",
    tsOffsetMs: 9 * HOUR_MS + 42 * MIN_MS,
    read: 0,
    flagged: 1,
    att: {
      filename: "Q4-board-deck-v4.pdf",
      mimeType: "application/pdf",
      content: "%PDF-1.7 Q4 Board Deck v4 Runway Table",
    },
  },
  {
    rowId: 1002,
    convId: 502,
    mb: 1,
    acc: "dirk@tidewell.co",
    sender: "Daniel Kessler",
    email: "daniel@kessler-legal.co",
    to: "Dirk Beukes <dirk@tidewell.co>",
    cc: "Sanne Hoekstra <sanne@tidewell.co>",
    subject: "Contract renewal redlines · §4.2",
    summary: "Attached clean redlines on §4.2 notice period (30 days) and annual cap.",
    body: "Hi Dirk,\n\nWe reviewed §4.2 and moved the mutual termination notice to 30 days with the 5% annual renewal cap preserved.\n\nHappy to counter-sign once you confirm.",
    tsOffsetMs: -7 * HOUR_MS,
    read: 1,
    flagged: 0,
    att: {
      filename: "Tidewell-Renewal-Redlines-v3.pdf",
      mimeType: "application/pdf",
      content: "%PDF-1.7 Renewal Redlines 4.2",
    },
  },
  {
    rowId: 1003,
    convId: 503,
    mb: 1,
    acc: "dirk@tidewell.co",
    sender: "Sanne Hoekstra",
    email: "sanne@tidewell.co",
    to: "Dirk Beukes <dirk@tidewell.co>",
    subject: "Launch week checklist and website copy",
    summary: "Final hero copy and FAQ timings are locked for Thursday morning launch.",
    body: "Hi Dirk,\n\nLocked the launch week checklist and pushed the updated website copy to staging. Ready whenever notarization signs off.",
    tsOffsetMs: -10 * HOUR_MS,
    read: 1,
    flagged: 0,
  },
  {
    rowId: 1004,
    convId: 504,
    mb: 1,
    acc: "dirk@tidewell.co",
    sender: "Ines Carvalho",
    email: "ines@tidewell.co",
    to: "Dirk Beukes <dirk@tidewell.co>",
    subject: "Updated retina icon exports",
    summary: "Exported Cobalt, Carbon, and Stone icon assets at 1x/2x/1024px.",
    body: "Hey Dirk,\n\nAttached the final Cobalt, Carbon, and Stone icon sets verified on both Retina and 1x external monitors.",
    tsOffsetMs: -12 * HOUR_MS,
    read: 1,
    flagged: 0,
    att: {
      filename: "airdust-icons-retina.zip",
      mimeType: "application/zip",
      content: "PK\x03\x04 icons",
    },
  },
  {
    rowId: 1005,
    convId: 505,
    mb: 2,
    acc: "dirk@stoffberg.dev",
    sender: "Kgomotso Dlamini",
    email: "kgomotso@apple-dev.example",
    to: "Dirk Beukes <dirk@stoffberg.dev>",
    subject: "Apple Developer certificate renewal",
    summary: "Developer ID Application certificate verified through Jan 2028.",
    body: "Hi Dirk,\n\nYour Developer ID Application certificate (8HFP39249L) is active and verified for notarization.",
    tsOffsetMs: -32 * HOUR_MS,
    read: 1,
    flagged: 0,
  },
  {
    rowId: 1006,
    convId: 506,
    mb: 1,
    acc: "dirk@tidewell.co",
    sender: "Joris Verhoeven",
    email: "joris@tidewell.co",
    to: "Dirk Beukes <dirk@tidewell.co>",
    subject: "Day view spacing explorations",
    summary: "Compared 80px/hr vs 84px/hr day grid density with 50/50 conflict splits.",
    body: "Hi Dirk,\n\nShared the Day view spacing comparisons. Conflict splits read cleanly down to 30-minute meetings.",
    tsOffsetMs: -39 * HOUR_MS,
    read: 1,
    flagged: 0,
  },
  {
    rowId: 1007,
    convId: 507,
    mb: 1,
    acc: "dirk@tidewell.co",
    sender: "Thabo Mokoena",
    email: "thabo@tidewell.co",
    to: "Dirk Beukes <dirk@tidewell.co>",
    subject: "Notarization checklist for v2.4",
    summary: "Hardened runtime, RunAsNode fuse OFF, and stapler ticket all green.",
    body: "Hey Dirk,\n\nConfirmed RunAsNode fuse is OFF on Airdust.app and the notary ticket stapled cleanly on arm64.",
    tsOffsetMs: -40 * HOUR_MS,
    read: 1,
    flagged: 0,
  },
];
