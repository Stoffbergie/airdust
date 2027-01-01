// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { extractLeveldbLogRecords, extractLeveldbTableBlocks } from "./slackLeveldbBinary.ts";

const MAX_TOKEN_CANDIDATES = 64;
const XOXC_RE = /xoxc-(?:[0-9]+-){2,4}[a-f0-9]{16,}/gi;

/** Extracted Slack Desktop `xoxc-` tokens and Enterprise Grid workspace hints from local storage. */
export interface SlackLocalStorageData {
  readonly tokens: ReadonlyArray<string>;
  readonly enterpriseTeamHints: ReadonlyMap<string, ReadonlyArray<string>>;
}

interface ScanAccumulator {
  readonly prioritizedTokens: Set<string>;
  readonly fallbackTokens: Set<string>;
  readonly enterpriseHints: Map<string, Set<string>>;
}

function addRegexTokens(text: string, out: Set<string>): void {
  for (const match of text.matchAll(XOXC_RE)) {
    if (match[0].length > 0 && out.size < MAX_TOKEN_CANDIDATES) {
      out.add(match[0]);
    }
  }
}

function addEnterpriseHint(
  map: Map<string, Set<string>>,
  enterpriseId: string,
  teamId: string,
): void {
  if (!enterpriseId.startsWith("E") || !teamId.startsWith("T")) return;
  let set = map.get(enterpriseId);
  if (set === undefined) {
    set = new Set<string>();
    map.set(enterpriseId, set);
  }
  set.add(teamId);
}

function readStringField(rec: Record<string, unknown>, key: string): string {
  const val = rec[key];
  return typeof val === "string" ? val.trim() : "";
}

function readTeamEnterpriseId(rec: Record<string, unknown>): string {
  const direct = readStringField(rec, "enterprise_id") || readStringField(rec, "enterpriseId");
  if (direct.length > 0) return direct;
  const nested = rec["enterprise"];
  return typeof nested === "object" && nested !== null
    ? readStringField(nested as Record<string, unknown>, "id")
    : "";
}

function collectTeamMapEntries(teamsObj: unknown, acc: ScanAccumulator): void {
  if (typeof teamsObj !== "object" || teamsObj === null) return;
  for (const [key, value] of Object.entries(teamsObj as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue;
    const rec = value as Record<string, unknown>;
    const token = readStringField(rec, "token");
    if (token.startsWith("xoxc-") && acc.prioritizedTokens.size < MAX_TOKEN_CANDIDATES) {
      acc.prioritizedTokens.add(token);
    }
    const id = readStringField(rec, "id") || key;
    addEnterpriseHint(acc.enterpriseHints, readTeamEnterpriseId(rec), id);
  }
}

function sliceBalancedJsonObject(text: string, braceStart: number): string | undefined {
  let depth = 0;
  let inString = false;
  let escaped = false;
  const maxEnd = Math.min(text.length, braceStart + 512_000);
  for (let i = braceStart; i < maxEnd; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(braceStart, i + 1);
    }
  }
  return undefined;
}

function scanStructuredTeamsInText(text: string, acc: ScanAccumulator): void {
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const marker = text.indexOf('"teams":{', searchFrom);
    if (marker === -1) break;
    const braceStart = marker + '"teams":'.length;
    const slice = sliceBalancedJsonObject(text, braceStart);
    searchFrom = braceStart + 1;
    if (slice === undefined) continue;
    try {
      collectTeamMapEntries(JSON.parse(slice), acc);
    } catch {
      continue;
    }
  }
}

function scanBufferForSlackData(buf: Uint8Array, acc: ScanAccumulator): void {
  const nodeBuf = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const latin1 = nodeBuf.toString("latin1");
  scanStructuredTeamsInText(latin1, acc);
  addRegexTokens(latin1, acc.fallbackTokens);
  if (!nodeBuf.includes(0)) return;
  for (const offset of [0, 1]) {
    if (nodeBuf.length - offset < 24) continue;
    const usableLen = nodeBuf.length - offset - ((nodeBuf.length - offset) % 2);
    const utf16 = nodeBuf.subarray(offset, offset + usableLen).toString("utf16le");
    scanStructuredTeamsInText(utf16, acc);
    addRegexTokens(utf16, acc.fallbackTokens);
  }
}

function readUtf8FileSafe(filePath: string): string | undefined {
  if (!NodeFS.existsSync(filePath)) return undefined;
  try {
    return NodeFS.readFileSync(filePath, "utf8");
  } catch {
    return undefined;
  }
}

function parseJsonRecord(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function scanJsonStorageFile(filePath: string, acc: ScanAccumulator): void {
  const raw = readUtf8FileSafe(filePath);
  if (raw === undefined) return;
  addRegexTokens(raw, acc.fallbackTokens);
  const parsed = parseJsonRecord(raw);
  if (parsed === undefined) return;
  collectTeamMapEntries(parsed["workspaces"], acc);
  collectTeamMapEntries(parsed["teams"], acc);
}

function sortLeveldbFilesNewestFirst(entries: ReadonlyArray<NodeFS.Dirent>): ReadonlyArray<string> {
  const logs: Array<string> = [];
  const tables: Array<string> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.endsWith(".log")) logs.push(entry.name);
    else if (entry.name.endsWith(".ldb")) tables.push(entry.name);
  }
  const desc = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });
  return [...logs.sort(desc), ...tables.sort(desc)];
}

function scanLeveldbDirectory(dirPath: string, acc: ScanAccumulator): void {
  if (!NodeFS.existsSync(dirPath)) return;
  const names = sortLeveldbFilesNewestFirst(NodeFS.readdirSync(dirPath, { withFileTypes: true }));
  for (const name of names) {
    try {
      const fileBytes = NodeFS.readFileSync(NodePath.join(dirPath, name));
      const chunks = name.endsWith(".ldb")
        ? extractLeveldbTableBlocks(fileBytes)
        : extractLeveldbLogRecords(fileBytes);
      for (const chunk of chunks) {
        scanBufferForSlackData(chunk, acc);
      }
      scanBufferForSlackData(fileBytes, acc);
    } catch {
      continue;
    }
  }
}

/**
 * Extracts `xoxc-` tokens and Enterprise Grid workspace hints from Slack Desktop storage
 * (Snappy-compressed LevelDB `.ldb` SSTables, `.log` WAL files, UTF-16LE entries, and
 * `root-state.json`).
 */
export function extractSlackLocalStorageData(slackRoot: string): SlackLocalStorageData {
  const acc: ScanAccumulator = {
    prioritizedTokens: new Set<string>(),
    fallbackTokens: new Set<string>(),
    enterpriseHints: new Map<string, Set<string>>(),
  };
  scanJsonStorageFile(NodePath.join(slackRoot, "storage", "root-state.json"), acc);
  scanLeveldbDirectory(NodePath.join(slackRoot, "Local Storage", "leveldb"), acc);
  const merged = new Set<string>([...acc.prioritizedTokens, ...acc.fallbackTokens]);
  const hintsMap = new Map<string, ReadonlyArray<string>>();
  for (const [enterpriseId, ids] of acc.enterpriseHints) {
    hintsMap.set(enterpriseId, [...ids]);
  }
  return {
    tokens: [...merged].slice(0, MAX_TOKEN_CANDIDATES),
    enterpriseTeamHints: hintsMap,
  };
}
