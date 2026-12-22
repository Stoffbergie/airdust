// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as NodeZlib from "node:zlib";

import { MAIL_FIXTURE_SEEDS, type MailFixtureSeed } from "./mailFixtureSeeds.ts";

/** Paths to real on-disk local provider fixture databases generated for Linux/offline execution. */
export interface LocalFixturePaths {
  readonly rootDir: string;
  readonly mailRoot: string;
  readonly notesDbPath: string;
  readonly remindersDir: string;
}

const CORE_DATA_EPOCH_MS = Date.UTC(2001, 0, 1);

function encodeVarint(val: number): Buffer {
  const bytes: Array<number> = [];
  let v = val >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

function encodeLengthDelimited(fieldNum: number, payload: Buffer): Buffer {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(payload.length), payload]);
}

function encodeNumberField(fieldNum: number, value: number): Buffer {
  return Buffer.concat([encodeVarint(fieldNum << 3), encodeVarint(value)]);
}

/** Encodes a note whose last lines are checklist items, as Apple Notes stores it. */
function encodeNoteProtobufGzip(text: string, todos: ReadonlyArray<boolean>): Buffer {
  const lines = text.split("\n");
  const firstTodoLine = lines.length - todos.length;
  const runs = lines.map((line, index) => {
    const isLast = index === lines.length - 1;
    const done = todos[index - firstTodoLine];
    const style =
      done === undefined
        ? Buffer.alloc(0)
        : encodeLengthDelimited(5, encodeNumberField(2, done ? 1 : 0));
    return encodeLengthDelimited(
      5,
      Buffer.concat([
        encodeNumberField(1, line.length + (isLast ? 0 : 1)),
        encodeLengthDelimited(2, style),
      ]),
    );
  });
  const note = Buffer.concat([encodeLengthDelimited(2, Buffer.from(text, "utf8")), ...runs]);
  return NodeZlib.gzipSync(encodeLengthDelimited(2, encodeLengthDelimited(3, note)));
}

function messageIdOf(seed: MailFixtureSeed): string {
  return `<msg-${String(seed.rowId)}@${seed.acc.split("@")[1] ?? "tidewell.co"}>`;
}

function writeEmlxMessage(versionRoot: string, storeUuid: string, seed: MailFixtureSeed): void {
  const thousands = Math.floor(seed.rowId / 1000);
  const digits = thousands > 0 ? String(thousands).split("").reverse() : [];
  const dir = NodePath.join(
    versionRoot,
    seed.acc,
    "INBOX.mbox",
    storeUuid,
    "Data",
    ...digits,
    "Messages",
  );
  NodeFS.mkdirSync(dir, { recursive: true });
  const boundary = `----=_AirdustPart_${String(seed.rowId)}`;
  const headers = [
    `From: ${seed.sender} <${seed.email}>`,
    `To: ${seed.to}`,
    ...(seed.cc !== undefined ? [`Cc: ${seed.cc}`] : []),
    `Subject: ${seed.subject}`,
    `Message-ID: ${messageIdOf(seed)}`,
    `MIME-Version: 1.0`,
  ];
  const rfc822 =
    seed.att !== undefined
      ? [
          ...headers,
          `Content-Type: multipart/mixed; boundary="${boundary}"`,
          "",
          `--${boundary}`,
          `Content-Type: text/plain; charset=utf-8`,
          "",
          seed.body,
          `--${boundary}`,
          `Content-Type: ${seed.att.mimeType}; name="${seed.att.filename}"`,
          `Content-Transfer-Encoding: base64`,
          `Content-Disposition: attachment; filename="${seed.att.filename}"`,
          "",
          Buffer.from(seed.att.content, "utf8").toString("base64"),
          `--${boundary}--`,
          "",
        ].join("\r\n")
      : [...headers, `Content-Type: text/plain; charset=utf-8`, "", seed.body, ""].join("\r\n");

  const rfcBuf = Buffer.from(rfc822, "utf8");
  const plist = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>flags</key><integer>8590195713</integer></dict></plist>`;
  NodeFS.writeFileSync(
    NodePath.join(dir, `${String(seed.rowId)}.emlx`),
    Buffer.concat([Buffer.from(`${String(rfcBuf.length)}\n`), rfcBuf, Buffer.from(plist)]),
  );
}

const MAIL_FIXTURE_SCHEMA = `
  CREATE TABLE properties (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE mailboxes (ROWID INTEGER PRIMARY KEY, url TEXT, total_count INTEGER, unread_count INTEGER, deleted_count INTEGER);
  CREATE TABLE addresses (ROWID INTEGER PRIMARY KEY, address TEXT, comment TEXT);
  CREATE TABLE subjects (ROWID INTEGER PRIMARY KEY, subject TEXT);
  CREATE TABLE summaries (ROWID INTEGER PRIMARY KEY, summary TEXT);
  CREATE TABLE message_global_data (ROWID INTEGER PRIMARY KEY, message_id_header TEXT);
  CREATE TABLE messages (
    ROWID INTEGER PRIMARY KEY, global_message_id INTEGER, conversation_id INTEGER,
    sender INTEGER, subject INTEGER, summary INTEGER, mailbox INTEGER,
    date_received INTEGER, read INTEGER, flagged INTEGER, deleted INTEGER
  );
  CREATE TABLE labels (message_id INTEGER, mailbox_id INTEGER, PRIMARY KEY(message_id, mailbox_id));
  CREATE TABLE attachments (message INTEGER, attachment_id TEXT, name TEXT);
`;

const NOTE_SEEDS = [
  {
    pk: 10,
    id: "note-arch-bench",
    folder: 1,
    title: "Architecture & Storage Benchmark Notes",
    text: "Architecture & Storage Benchmark Notes\nSingle FULL WAL store.sqlite with 3-lane concurrency.\nPer-account detail=full FTS5 with event-time rowids.\nTwo-tier B-tree for 180k calendar events.",
    todos: [true, true, false],
    locked: 0,
  },
  {
    pk: 11,
    id: "note-board-prep",
    folder: 2,
    title: "Q4 Board Deck Talking Points",
    text: "Q4 Board Deck Talking Points\nSlide 6 runway sits at 22.4 months with arm64 release on track.\nConfirm §4.2 renewal redlines with Daniel Kessler before Thursday.",
    todos: [true, false],
    locked: 0,
  },
  {
    pk: 12,
    id: "note-personal-vault",
    folder: 3,
    title: "Personal Tax Docs",
    text: "Encrypted",
    todos: [],
    locked: 1,
  },
];

function buildMailEnvelopeFixture(mailRoot: string, nowMs: number): void {
  const versionRoot = NodePath.join(mailRoot, "V11");
  const mailData = NodePath.join(versionRoot, "MailData");
  NodeFS.mkdirSync(mailData, { recursive: true });
  const indexPath = NodePath.join(mailData, "Envelope Index");
  if (NodeFS.existsSync(indexPath)) {
    return;
  }
  const storeUuid = "AIRDUST-STORE-V11";
  const db = new DatabaseSync(indexPath);
  db.exec(MAIL_FIXTURE_SCHEMA);
  db.exec(`
    INSERT INTO properties VALUES ('UUID', '${storeUuid}');
    INSERT INTO mailboxes VALUES (1, 'imap://dirk@tidewell.co/INBOX.mbox', 7, 1, 0);
    INSERT INTO mailboxes VALUES (2, 'imap://dirk@home.example/INBOX.mbox', 1, 0, 0);
    INSERT INTO mailboxes VALUES (3, 'imap://dirk@tidewell.co/[Gmail]/Important.mbox', 2, 0, 0);
  `);
  const dayStart = nowMs - (nowMs % 86_400_000);
  db.exec("BEGIN");
  for (let i = 0; i < MAIL_FIXTURE_SEEDS.length; i += 1) {
    const m = MAIL_FIXTURE_SEEDS[i];
    if (m === undefined) {
      continue;
    }
    const idx = i + 1;
    db.prepare(`INSERT INTO addresses VALUES (?, ?, ?)`).run(idx, m.email, m.sender);
    db.prepare(`INSERT INTO subjects VALUES (?, ?)`).run(idx, m.subject);
    db.prepare(`INSERT INTO summaries VALUES (?, ?)`).run(idx, m.summary);
    db.prepare(`INSERT INTO message_global_data VALUES (?, ?)`).run(m.rowId, messageIdOf(m));
    db.prepare(`INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`).run(
      m.rowId,
      m.rowId,
      m.convId,
      idx,
      idx,
      idx,
      m.mb,
      Math.floor((dayStart + m.tsOffsetMs) / 1000),
      m.read,
      m.flagged,
    );
    db.prepare(`INSERT INTO labels VALUES (?, ?)`).run(m.rowId, m.mb);
    if (m.rowId === 1001 || m.rowId === 1002) {
      db.prepare(`INSERT INTO labels VALUES (?, 3)`).run(m.rowId);
    }
    if (m.att !== undefined) {
      db.prepare(`INSERT INTO attachments VALUES (?, '1.2', ?)`).run(m.rowId, m.att.filename);
    }
    writeEmlxMessage(versionRoot, storeUuid, m);
  }
  db.exec("COMMIT");
  db.close();
}

function buildNotesFixture(notesDbPath: string, nowMs: number): void {
  if (NodeFS.existsSync(notesDbPath)) {
    return;
  }
  NodeFS.mkdirSync(NodePath.dirname(notesDbPath), { recursive: true });
  const db = new DatabaseSync(notesDbPath);
  db.exec(`
    CREATE TABLE ZICCLOUDSYNCINGOBJECT (
      Z_PK INTEGER PRIMARY KEY, ZIDENTIFIER TEXT, ZTITLE1 TEXT, ZTITLE2 TEXT,
      ZFOLDER INTEGER, ZMODIFICATIONDATE1 REAL, ZISPASSWORDPROTECTED INTEGER, ZMARKEDFORDELETION INTEGER
    );
    CREATE TABLE ZICNOTEDATA (Z_PK INTEGER PRIMARY KEY, ZNOTE INTEGER, ZDATA BLOB);
    INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZTITLE2, ZMARKEDFORDELETION) VALUES (1, 'Work notes', 0);
    INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZTITLE2, ZMARKEDFORDELETION) VALUES (2, 'Meeting notes', 0);
    INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZTITLE2, ZMARKEDFORDELETION) VALUES (3, 'Personal', 0);
  `);
  const modSec = (nowMs - CORE_DATA_EPOCH_MS) / 1000;
  for (const n of NOTE_SEEDS) {
    db.prepare(
      `INSERT INTO ZICCLOUDSYNCINGOBJECT(Z_PK, ZIDENTIFIER, ZTITLE1, ZFOLDER, ZMODIFICATIONDATE1, ZISPASSWORDPROTECTED, ZMARKEDFORDELETION)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
    ).run(n.pk, n.id, n.title, n.folder, modSec, n.locked);
    if (n.locked === 0) {
      db.prepare(`INSERT INTO ZICNOTEDATA(Z_PK, ZNOTE, ZDATA) VALUES (?, ?, ?)`).run(
        n.pk,
        n.pk,
        encodeNoteProtobufGzip(n.text, n.todos),
      );
    }
  }
  db.close();
}

function buildRemindersFixture(remindersDir: string, nowMs: number): void {
  const dbPath = NodePath.join(remindersDir, "Data-1.sqlite");
  if (NodeFS.existsSync(dbPath)) {
    return;
  }
  NodeFS.mkdirSync(remindersDir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE ZREMCDBASELIST (
      Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, ZNAME TEXT, ZCKIDENTIFIER TEXT,
      ZMARKEDFORDELETION INTEGER, ZMEMBERSHIPSOFREMINDERSINSECTIONSASDATA BLOB
    );
    CREATE TABLE ZREMCDBASESECTION (
      Z_PK INTEGER PRIMARY KEY, ZDISPLAYNAME TEXT, ZCKIDENTIFIER TEXT, ZMARKEDFORDELETION INTEGER
    );
    CREATE TABLE ZREMCDREMINDER (
      Z_PK INTEGER PRIMARY KEY, ZACCOUNT INTEGER, ZLIST INTEGER, ZCKIDENTIFIER TEXT, ZTITLE TEXT,
      ZNOTES TEXT, ZDUEDATE REAL, ZCREATIONDATE REAL, ZCOMPLETIONDATE REAL, ZALLDAY INTEGER,
      ZFLAGGED INTEGER, ZCOMPLETED INTEGER, ZMARKEDFORDELETION INTEGER
    );
    CREATE TABLE ZREMCDHASHTAGLABEL (Z_PK INTEGER PRIMARY KEY, ZNAME TEXT);
    CREATE TABLE ZREMCDOBJECT (
      Z_PK INTEGER PRIMARY KEY, ZREMINDER3 INTEGER, ZHASHTAGLABEL INTEGER, ZMARKEDFORDELETION INTEGER
    );
    INSERT INTO ZREMCDBASESECTION VALUES
      (1, 'Launch week', 'section-launch', 0), (2, 'Contracts', 'section-contracts', 0);
    INSERT INTO ZREMCDBASELIST VALUES
      (1, 3, 'Work tasks', 'list-work', 0,
       '{"memberships":[{"memberID":"rem-notarize","groupID":"section-launch","modifiedOn":1}]}'),
      (2, 3, 'Follow-ups', 'list-followups', 0,
       '{"memberships":[{"memberID":"rem-kessler","groupID":"section-contracts","modifiedOn":1}]}'),
      (3, 3, 'Personal', 'list-personal', 0, NULL);
    INSERT INTO ZREMCDHASHTAGLABEL VALUES (1, 'release'), (2, 'macos'), (3, 'legal');
    INSERT INTO ZREMCDOBJECT VALUES (1, 1, 1, 0), (2, 1, 2, 0), (3, 2, 3, 0);
  `);
  const createdSec = (nowMs - CORE_DATA_EPOCH_MS) / 1000;
  const dueSec = createdSec + 3 * 3600;
  const insert = db.prepare(
    `INSERT INTO ZREMCDREMINDER VALUES (?, 1, ?, ?, ?, NULL, ?, ?, NULL, 0, ?, 0, 0)`,
  );
  insert.run(
    1,
    1,
    "rem-notarize",
    "Verify notarization staple on release DMG",
    dueSec,
    createdSec,
    1,
  );
  insert.run(
    2,
    2,
    "rem-kessler",
    "Follow up with Daniel Kessler on §4.2 counter-signature",
    dueSec + 86_400,
    createdSec,
    0,
  );
  db.close();
}

/** Materializes real on-disk Apple Mail, Apple Notes, and Apple Reminders SQLite/`.emlx` stores. */
export function ensureLocalProviderFixtures(rootDir: string, nowMs: number): LocalFixturePaths {
  const mailRoot = NodePath.join(rootDir, "Mail");
  const notesDbPath = NodePath.join(rootDir, "Notes", "NoteStore.sqlite");
  const remindersDir = NodePath.join(rootDir, "Reminders", "Stores");
  buildMailEnvelopeFixture(mailRoot, nowMs);
  buildNotesFixture(notesDbPath, nowMs);
  buildRemindersFixture(remindersDir, nowMs);
  return { rootDir, mailRoot, notesDbPath, remindersDir };
}
