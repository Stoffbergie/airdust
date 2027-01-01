// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Schema from "effect/Schema";

import { FeedbackReport, FeedbackState } from "@airdust/contracts";

/** A report on this Mac. Its content is gone from here once it was sent. */
const StoredReport = Schema.Struct({
  id: Schema.String,
  /** Known only here. The server keeps a fingerprint of it, to answer how the report stands. */
  ticket: Schema.String,
  title: Schema.String,
  createdAt: Schema.Number,
  state: FeedbackState,
  isRefused: Schema.optional(Schema.Boolean),
  version: Schema.optional(Schema.String),
  note: Schema.optional(Schema.String),
  isNews: Schema.Boolean,
  /** Told about before the version with the fix ran here, so it is told once more after that. */
  isAwaitingUpdate: Schema.optional(Schema.Boolean),
  report: Schema.optional(FeedbackReport),
});
export type StoredReport = typeof StoredReport.Type;

const decodeStored = Schema.decodeUnknownSync(StoredReport);

function openFolder(dataDir: string): string {
  const folder = NodePath.join(dataDir, "feedback");
  NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

function readStored(path: string): StoredReport | undefined {
  try {
    return decodeStored(JSON.parse(NodeFS.readFileSync(path, "utf8")));
  } catch {
    return undefined;
  }
}

/** Every report made on this Mac, the newest first. */
export function listStoredReports(dataDir: string): Array<StoredReport> {
  const folder = NodePath.join(dataDir, "feedback");
  if (!NodeFS.existsSync(folder)) return [];
  return NodeFS.readdirSync(folder)
    .filter((name) => name.endsWith(".json"))
    .flatMap((name) => readStored(NodePath.join(folder, name)) ?? [])
    .toSorted((a, b) => b.createdAt - a.createdAt);
}

export function writeStoredReport(dataDir: string, stored: StoredReport): void {
  const path = NodePath.join(openFolder(dataDir), `${stored.id}.json`);
  NodeFS.writeFileSync(`${path}.new`, JSON.stringify(stored), { mode: 0o600 });
  NodeFS.renameSync(`${path}.new`, path);
}

export function removeStoredReport(dataDir: string, stored: StoredReport): void {
  NodeFS.rmSync(NodePath.join(openFolder(dataDir), `${stored.id}.json`), { force: true });
}
