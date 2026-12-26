// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { encodeNoteBody, encodeNoteTable, type NoteFixtureLine } from "./noteFixtureEncoder.ts";

const CORE_DATA_EPOCH_MS = Date.UTC(2001, 0, 1);
const DAY_MS = 86_400_000;
const STYLES = { heading: 1, code: 4, bullet: 100, check: 103 };
const BENCHMARK_TABLE_ID = "table-arch-bench";
const BENCHMARK_ROWS = [
  ["", "Last week", "Now"],
  ["Cold launch", "410 ms", "180 ms"],
  ["Background memory", "71 MB", "44 MB"],
  ["Opening a busy week", "96 ms", "31 ms"],
];

interface NoteSeed {
  readonly pk: number;
  readonly id: string;
  readonly folder: number;
  readonly title: string;
  readonly ageMs: number;
  /** A note without lines is locked. */
  readonly lines?: ReadonlyArray<NoteFixtureLine>;
}

const NOTE_SEEDS: ReadonlyArray<NoteSeed> = [
  {
    pk: 10,
    id: "note-arch-bench",
    folder: 1,
    title: "Architecture & Storage Benchmark Notes",
    ageMs: 0,
    lines: [
      {
        text: "For the 10:30 sync with Joris and Thabo. Cold launch is down to 180 ms on the arm64 build.",
        bold: "180 ms",
      },
      { text: "Storage", style: STYLES.heading },
      {
        text: "Single FULL WAL store.sqlite with 3-lane concurrency.",
        style: STYLES.check,
        isDone: true,
      },
      {
        text: "Per-account detail=full FTS5 with event-time rowids.",
        style: STYLES.check,
        isDone: true,
      },
      { text: "Two-tier B-tree for 180k calendar events.", style: STYLES.check, isDone: false },
      { text: "Results", style: STYLES.heading },
      { text: "", tableId: BENCHMARK_TABLE_ID },
      { text: "SELECT rowid, title FROM events", style: STYLES.code },
      {
        text: "WHERE starts_at BETWEEN ?1 AND ?2 ORDER BY starts_at;",
        style: STYLES.code,
      },
      {
        text: "EventKit sync stayed quiet during sleep-wake testing. Joris, 09:41",
        isQuote: true,
      },
      { text: "Still open", style: STYLES.heading },
      { text: "Run the background service for a full day on battery.", style: STYLES.bullet },
      { text: "Try a mailbox with a million messages.", style: STYLES.bullet },
    ],
  },
  {
    pk: 11,
    id: "note-board-prep",
    folder: 2,
    title: "Q4 Board Deck Talking Points",
    ageMs: DAY_MS,
    lines: [
      { text: "Board call on Thursday, 11:00." },
      {
        text: "Slide 6 runway sits at 22.4 months with the arm64 contractor line.",
        style: STYLES.check,
        isDone: true,
      },
      {
        text: "Confirm §4.2 renewal redlines with Daniel Kessler before Thursday.",
        style: STYLES.check,
        isDone: false,
      },
      { text: "If they ask", style: STYLES.heading },
      { text: "Burn is flat since October, November closed on Monday.", style: STYLES.bullet },
      { text: "2.4.0 ships this week, notarized and signed.", style: STYLES.bullet },
    ],
  },
  { pk: 12, id: "note-personal-vault", folder: 3, title: "Personal Tax Docs", ageMs: 2 * DAY_MS },
];

/** Writes the sample Apple Notes store, unless it is there already. */
export function buildNotesFixture(notesDbPath: string, nowMs: number): void {
  if (NodeFS.existsSync(notesDbPath)) return;
  NodeFS.mkdirSync(NodePath.dirname(notesDbPath), { recursive: true });
  const db = new DatabaseSync(notesDbPath);
  db.exec(`
    CREATE TABLE ZICCLOUDSYNCINGOBJECT (
      Z_PK INTEGER PRIMARY KEY, ZIDENTIFIER TEXT, ZTITLE1 TEXT, ZTITLE2 TEXT, ZTYPEUTI TEXT,
      ZFOLDER INTEGER, ZMODIFICATIONDATE1 REAL, ZISPASSWORDPROTECTED INTEGER,
      ZMARKEDFORDELETION INTEGER, ZMERGEABLEDATA1 BLOB
    );
    CREATE TABLE ZICNOTEDATA (Z_PK INTEGER PRIMARY KEY, ZNOTE INTEGER, ZDATA BLOB);
    INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZTITLE2, ZMARKEDFORDELETION) VALUES (1, 'Work notes', 0);
    INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZTITLE2, ZMARKEDFORDELETION) VALUES (2, 'Meeting notes', 0);
    INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZTITLE2, ZMARKEDFORDELETION) VALUES (3, 'Personal', 0);
  `);
  db.prepare(
    `INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZIDENTIFIER, ZTYPEUTI, ZMERGEABLEDATA1)
     VALUES (20, ?, 'com.apple.notes.table', ?)`,
  ).run(BENCHMARK_TABLE_ID, encodeNoteTable(BENCHMARK_ROWS));
  for (const { pk, id, folder, title, ageMs, lines } of NOTE_SEEDS) {
    const changedAt = (nowMs - ageMs - CORE_DATA_EPOCH_MS) / 1000;
    db.prepare(
      `INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZIDENTIFIER, ZTITLE1, ZFOLDER, ZMODIFICATIONDATE1, ZISPASSWORDPROTECTED, ZMARKEDFORDELETION)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
    ).run(pk, id, title, folder, changedAt, lines === undefined ? 1 : 0);
    if (lines === undefined) continue;
    db.prepare(`INSERT INTO ZICNOTEDATA(Z_PK, ZNOTE, ZDATA) VALUES (?, ?, ?)`).run(
      pk,
      pk,
      encodeNoteBody([{ text: title, style: 0 }, ...lines]),
    );
  }
  db.close();
}
