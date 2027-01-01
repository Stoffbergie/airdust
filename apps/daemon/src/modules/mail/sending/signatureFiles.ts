// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { parsePlist } from "../../../formats/plistFile.ts";
import { findEnvelopeIndex } from "../sync/mailPaths.ts";

const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const MAX_SETTINGS_BYTES = 20 * 1024 * 1024;
const PREFERENCES =
  "Library/Containers/com.apple.mail/Data/Library/Preferences/com.apple.mail.plist";
const NO_SIGNATURE_METHODS: ReadonlyArray<unknown> = ["None", "NoSignature"];

function readFileUpTo(maxBytes: number, path: string): Buffer | undefined {
  try {
    const stats = NodeFS.statSync(path);
    return stats.isFile() && stats.size <= maxBytes ? NodeFS.readFileSync(path) : undefined;
  } catch {
    return undefined;
  }
}

/** Mail's settings can be large, and are needed for every mail that is opened. */
const knownPlists = new Map<string, { readonly version: string; readonly plist: unknown }>();

function readPlist(path: string): unknown {
  try {
    const { ctimeMs, size } = NodeFS.statSync(path);
    const version = `${String(ctimeMs)}-${String(size)}`;
    const known = knownPlists.get(path);
    if (known?.version === version) return known.plist;
    const bytes = readFileUpTo(MAX_SETTINGS_BYTES, path);
    if (bytes === undefined) return undefined;
    const plist = parsePlist(bytes);
    knownPlists.set(path, { version, plist });
    return plist;
  } catch {
    return undefined;
  }
}

/** Looks up a key of a property list. Accounts are found however their id is written. */
function valueOf(plist: unknown, key: string): unknown {
  if (typeof plist !== "object" || plist === null) return undefined;
  const entry = Object.entries(plist).find(([name]) => name.toLowerCase() === key.toLowerCase());
  return entry?.[1];
}

function hasSignatures(folder: string): boolean {
  try {
    const names = NodeFS.readdirSync(folder);
    return names.some((name) => name === "AccountsMap.plist" || name.endsWith(".mailsignature"));
  } catch {
    return false;
  }
}

/** The signatures in the folder of Mail's newest version that has any. */
function findNewestSignatures(folder: string): string | undefined {
  try {
    const names = NodeFS.readdirSync(folder).filter((name) => /^V\d+$/.test(name));
    return names
      .sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)))
      .map((name) => NodePath.join(folder, name, "Signatures"))
      .find(hasSignatures);
  } catch {
    return undefined;
  }
}

/** Mail keeps signatures with its other files, or in iCloud Drive when it shares them. */
function findSignatureFolders(home: string): ReadonlyArray<string> {
  const mail = findEnvelopeIndex(NodePath.join(home, "Library", "Mail"));
  const cloud = findNewestSignatures(
    NodePath.join(home, "Library", "Mobile Documents", "com~apple~mail", "Data"),
  );
  return [
    ...(mail === undefined ? [] : [NodePath.join(mail.versionRoot, "MailData", "Signatures")]),
    ...(cloud === undefined ? [] : [cloud]),
  ];
}

/**
 * The signature Mail is set to use for an account, or else the account's first one. There is none
 * when Mail's settings cannot be read, as they may say to use another one or none.
 */
function findSignatureId(
  home: string,
  folders: ReadonlyArray<string>,
  accountUuid: string,
): string | undefined {
  const lists = folders
    .map((folder) => readPlist(NodePath.join(folder, "AccountsMap.plist")))
    .map((accounts) => valueOf(valueOf(accounts, accountUuid), "Signatures"))
    .filter(Array.isArray)
    .map((ids) => ids.filter((id) => typeof id === "string" && /^[\w-]+$/.test(id)));
  const preferences = readPlist(NodePath.join(home, PREFERENCES));
  if (preferences === undefined) return undefined;
  const method = valueOf(valueOf(preferences, "SignatureSelectionMethods"), accountUuid);
  if (NO_SIGNATURE_METHODS.includes(method)) return undefined;
  const chosen = valueOf(valueOf(preferences, "SignaturesSelected"), accountUuid);
  return lists.flat().find((id) => id === chosen) ?? lists[0]?.[0];
}

/** Reads the file of the signature Apple Mail uses for an account, if there is one to read. */
export function readSignatureFile(accountId: string, home = NodeOS.homedir()): Buffer | undefined {
  const folders = findSignatureFolders(home);
  const id = findSignatureId(home, folders, accountId.replace(/^mail:(?:uuid:)?/, ""));
  if (id === undefined) return undefined;
  const names = [`ubiquitous_${id}.mailsignature`, `${id}.mailsignature`];
  const path = folders
    .flatMap((folder) => names.map((name) => NodePath.join(folder, name)))
    .find((candidate) => NodeFS.existsSync(candidate));
  return path === undefined ? undefined : readFileUpTo(MAX_SIGNATURE_BYTES, path);
}
