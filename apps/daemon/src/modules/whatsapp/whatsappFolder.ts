// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { asRecord, asString } from "../../formats/jsonValue.ts";
import { parsePlist } from "../../formats/plistFile.ts";
import { probeFullDiskAccess } from "../accounts/permissionsProbe.ts";
import { readDatabaseStamp, readWhatsAppDatabase, type WhatsAppDb } from "./whatsappDatabase.ts";
import { describePhone, toWhatsAppId } from "./whatsappIds.ts";

const APP_GROUP = "group.net.whatsapp.WhatsApp.shared";

/** Who is signed in to WhatsApp on this Mac. */
export interface WhatsAppSession {
  readonly accountId: string;
  readonly selfId: string;
  /** The id that stands for the person where WhatsApp hides numbers, once it has one. */
  readonly selfHiddenId: string | undefined;
  readonly name: string;
  readonly phone: string;
  /** Changes when WhatsApp starts over with an empty database, as it does after signing out. */
  readonly storeId: string;
}

let knownStore: { readonly stamp: string; readonly id: string } | undefined;

/** Forgets which database WhatsApp has, once nobody uses WhatsApp in Airdust anymore. */
export function forgetWhatsAppStore(): void {
  knownStore = undefined;
  knownSettings = undefined;
}

/** Reads the path of something WhatsApp keeps on this Mac. */
export function whatsAppPath(...parts: ReadonlyArray<string>): string {
  return NodePath.join(NodeOS.homedir(), "Library", "Group Containers", APP_GROUP, ...parts);
}

export function whatsAppChatsPath(): string {
  return whatsAppPath("ChatStorage.sqlite");
}

/**
 * Whether Airdust may look at what WhatsApp keeps. Without Full Disk Access macOS would ask about
 * it, so nothing is touched then.
 */
export function mayReadWhatsApp(): boolean {
  return probeFullDiskAccess("live") !== "denied";
}

/** Whether WhatsApp was used on this Mac. */
export function hasWhatsAppChats(): boolean {
  return mayReadWhatsApp() && NodeFS.existsSync(whatsAppChatsPath());
}

let knownSettings:
  | { readonly stamp: string; readonly settings: Record<string, unknown> }
  | undefined;

/** Reads what WhatsApp keeps about who is signed in, from memory while that is the same file. */
function readSettings(): Record<string, unknown> {
  const path = whatsAppPath("Library", "Preferences", `${APP_GROUP}.plist`);
  const stats = NodeFS.statSync(path, { bigint: true, throwIfNoEntry: false });
  if (stats === undefined) return {};
  const stamp = `${String(stats.ino)}:${String(stats.size)}:${String(stats.mtimeNs)}`;
  if (knownSettings?.stamp === stamp) return knownSettings.settings;
  const settings = asRecord(parsePlist(NodeFS.readFileSync(path)));
  knownSettings = { stamp, settings };
  return settings;
}

function readStoreIdFrom(db: WhatsAppDb): string {
  return asString(db.prepare(`SELECT Z_UUID AS id FROM Z_METADATA LIMIT 1`).get()?.["id"]);
}

/** Reads which database this is, from memory while WhatsApp wrote nothing since. */
function readStoreId(): string {
  const path = whatsAppChatsPath();
  const stamp = readDatabaseStamp(path);
  if (knownStore?.stamp === stamp) return knownStore.id;
  const id = readWhatsAppDatabase(path, readStoreIdFrom);
  knownStore = { stamp, id };
  return id;
}

/** Reads who is signed in, or nothing when nobody is. */
export function readWhatsAppSession(): WhatsAppSession | undefined {
  if (!hasWhatsAppChats()) return undefined;
  const settings = readSettings();
  const selfId = toWhatsAppId(asString(settings["OwnJabberID"]));
  if (selfId.length === 0) return undefined;
  return {
    accountId: `whatsapp:${selfId}`,
    selfId,
    selfHiddenId: toWhatsAppId(asString(settings["lid"])) || undefined,
    name: asString(settings["FullUserName"]) || "You",
    phone: describePhone(selfId) ?? "",
    storeId: readStoreId(),
  };
}

/** Refuses before anything is touched, because macOS would ask the person about it. */
export function requireWhatsAppAccess(): void {
  if (!mayReadWhatsApp())
    throw new KnownFailure("WhatsApp cannot be read without Full Disk Access.");
}

/** Reads from the chats of this person, unless WhatsApp has those of somebody else by now. */
export function readWhatsAppChats<T>(
  { accountId, storeId }: Pick<WhatsAppSession, "accountId" | "storeId">,
  read: (db: WhatsAppDb) => T,
): T {
  requireWhatsAppAccess();
  const isSameAccount = readWhatsAppSession()?.accountId === accountId;
  return readWhatsAppDatabase(whatsAppChatsPath(), (db) => {
    if (!isSameAccount || readStoreIdFrom(db) !== storeId) {
      throw new KnownFailure("WhatsApp is no longer signed in to this account.");
    }
    return read(db);
  });
}
