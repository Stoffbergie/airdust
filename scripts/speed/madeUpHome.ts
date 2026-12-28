// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ensureLocalProviderFixtures } from "../../apps/daemon/src/adapters/devFixtures/fixtureBuilder.ts";

const FIRST_ROW_ID = 5000;
const SENDERS = 60;
const MAIL_ACCOUNT = "dirk@tidewell.co";

function writeMailFile(versionRoot: string, rowId: number, sender: string): void {
  const folder = NodePath.join(
    versionRoot,
    MAIL_ACCOUNT,
    "INBOX.mbox/AIRDUST-STORE-V11/Data",
    String(Math.floor(rowId / 1000)),
    "Messages",
  );
  NodeFS.mkdirSync(folder, { recursive: true });
  const text = [
    `From: ${sender}`,
    `To: ${MAIL_ACCOUNT}`,
    `Subject: Update ${String(rowId)}`,
    `Message-ID: <msg-${String(rowId)}@tidewell.co>`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    `Here is update ${String(rowId)} on the plan for week ${String(rowId % 52)}. `.repeat(8),
  ].join("\r\n");
  NodeFS.writeFileSync(
    NodePath.join(folder, `${String(rowId)}.emlx`),
    `${String(text.length)}\n${text}<plist version="1.0"><dict></dict></plist>`,
  );
}

/** Puts more mail in Apple Mail's folder, as if it had just arrived. */
export function receiveMail(homeDir: string, count: number, nowMs: number): void {
  const versionRoot = NodePath.join(homeDir, "Library/Mail/V11");
  const indexPath = NodePath.join(versionRoot, "MailData/Envelope Index");
  const index = new DatabaseSync(indexPath);
  index.exec("BEGIN");
  for (let rowId = FIRST_ROW_ID; rowId < FIRST_ROW_ID + count; rowId += 1) {
    const person = `person${String(rowId % SENDERS)}`;
    const receivedAt = Math.floor(nowMs / 1000) - (rowId - FIRST_ROW_ID) * 600;
    index.exec(`
      INSERT INTO addresses VALUES (${String(rowId)}, '${person}@tidewell.co', '${person}');
      INSERT INTO subjects VALUES (${String(rowId)}, 'Update ${String(rowId)}');
      INSERT INTO summaries VALUES (${String(rowId)}, 'Here is update ${String(rowId)}');
      INSERT INTO message_global_data VALUES (${String(rowId)}, '<msg-${String(rowId)}@tidewell.co>');
      INSERT INTO messages VALUES (${Array.from({ length: 6 }, () => rowId).join(", ")}, 1,
        ${String(receivedAt)}, ${String(rowId % 2)}, 0, 0);
      INSERT INTO labels VALUES (${String(rowId)}, 1);
    `);
    writeMailFile(versionRoot, rowId, `${person} <${person}@tidewell.co>`);
  }
  index.exec("COMMIT");
  index.close();
  NodeFS.utimesSync(indexPath, nowMs / 1000, nowMs / 1000);
}

/** Creates a home folder with the sample mail, notes and reminders where macOS keeps them. */
export function buildMadeUpHome(homeDir: string, nowMs: number): void {
  const samples = ensureLocalProviderFixtures(homeDir, nowMs);
  const groups = NodePath.join(homeDir, "Library/Group Containers");
  const remindersDir = NodePath.join(groups, "group.com.apple.reminders/Container_v1");
  NodeFS.mkdirSync(remindersDir, { recursive: true });
  NodeFS.renameSync(samples.mailRoot, NodePath.join(homeDir, "Library/Mail"));
  NodeFS.renameSync(
    NodePath.dirname(samples.notesDbPath),
    NodePath.join(groups, "group.com.apple.notes"),
  );
  NodeFS.renameSync(samples.remindersDir, NodePath.join(remindersDir, "Stores"));
}
