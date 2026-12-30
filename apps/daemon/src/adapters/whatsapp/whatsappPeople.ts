// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { sqlAll } from "../../store/queryRows.ts";
import { UNNAMED_PERSON } from "../chatMessage.ts";
import type { AddedNames } from "./addedNames.ts";
import { readDatabaseStamp, readWhatsAppDatabase, type WhatsAppDb } from "./whatsappDatabase.ts";
import { whatsAppPath, type WhatsAppSession } from "./whatsappFolder.ts";
import { describePhone, toWhatsAppId } from "./whatsappIds.ts";

const NUMBERS_FILE = "LID.sqlite";
const CONTACTS_FILE = "ContactsV2.sqlite";
const BUSINESSES_FILE = "Biz/Biz.sqlite";
/** A number with the signs people and WhatsApp write in it. */
const NUMBER_RE = /^[\s\u202a-\u202e+().-]*\d[\d\s\u202a-\u202e().-]*$/;

/** What the address book of WhatsApp says. */
interface WhatsAppContacts {
  readonly nameById: ReadonlyMap<string, string>;
  /** The number behind an id that hides it, as far as WhatsApp knows. */
  readonly phoneIdByHiddenId: ReadonlyMap<string, string>;
  /** Businesses by their number and by the id that hides it. */
  readonly businessNameById: ReadonlyMap<string, string>;
}

/** Tells people apart and what they are called. */
export interface WhatsAppPeople {
  /** One id for one person, whichever of the two WhatsApp wrote down. */
  readonly idOf: (jid: string) => string;
  readonly nameOf: (id: string) => string;
  /** Whether someone is in one of the address books, or is the person themselves. */
  readonly isSaved: (id: string) => boolean;
  /** The name of someone when it was added to those WhatsApp has in its chats. */
  readonly findAddedName: (id: string) => string | undefined;
  /** Every id WhatsApp may have written down for a person. */
  readonly listIds: (id: string) => ReadonlyArray<string>;
}

let known: { readonly stamp: string; readonly contacts: WhatsAppContacts } | undefined;

function toHiddenId(value: string): string {
  return toWhatsAppId(value.includes("@") ? value : `${value}@lid`);
}

function toPhoneId(value: string): string {
  return toWhatsAppId(value.includes("@") ? value : `${value.replace(/\D/g, "")}@s.whatsapp.net`);
}

function readNumbers(path: string): Map<string, string> {
  if (!NodeFS.existsSync(path)) return new Map();
  const rows = readWhatsAppDatabase(path, (db) =>
    sqlAll<{ readonly hidden: string; readonly phone: string }>(
      db,
      `SELECT ZLID AS hidden, ZPHONENUMBER AS phone FROM ZWAPHONENUMBERLIDPAIR
       WHERE ZLID <> '' AND ZPHONENUMBER <> ''
       UNION ALL SELECT ZIDENTIFIER, ZPHONENUMBER FROM ZWAZACCOUNT
       WHERE ZIDENTIFIER <> '' AND ZPHONENUMBER <> ''`,
    ),
  );
  return new Map(rows.map(({ hidden, phone }) => [toHiddenId(hidden), toPhoneId(phone)]));
}

/** Reads names, and the numbers that WhatsApp's own list of numbers lacks. */
function readContacts(path: string, phoneIdByHiddenId: Map<string, string>): Map<string, string> {
  if (!NodeFS.existsSync(path)) return new Map();
  const rows = readWhatsAppDatabase(path, (db) =>
    sqlAll<{ readonly phone: string; readonly hidden: string; readonly name: string }>(
      db,
      `SELECT COALESCE(ZWHATSAPPID, '') AS phone, COALESCE(ZLID, '') AS hidden,
         COALESCE(NULLIF(ZFULLNAME, ''), NULLIF(ZBUSINESSNAME, ''), '') AS name
       FROM ZWAADDRESSBOOKCONTACT`,
    ),
  );
  const nameById = new Map<string, string>();
  for (const { phone, hidden, name } of rows) {
    if (phone !== "" && hidden !== "" && !phoneIdByHiddenId.has(toHiddenId(hidden))) {
      phoneIdByHiddenId.set(toHiddenId(hidden), toPhoneId(phone));
    }
    if (name === "") continue;
    if (phone !== "") nameById.set(toPhoneId(phone), name);
    if (hidden === "") continue;
    nameById.set(toHiddenId(hidden), name);
    const linkedPhoneId = phoneIdByHiddenId.get(toHiddenId(hidden));
    if (linkedPhoneId !== undefined && !nameById.has(linkedPhoneId)) {
      nameById.set(linkedPhoneId, name);
    }
  }
  return nameById;
}

/** Reads what businesses are called, which WhatsApp keeps apart from people. */
function readBusinesses(
  path: string,
  phoneIdByHiddenId: ReadonlyMap<string, string>,
): Map<string, string> {
  if (!NodeFS.existsSync(path)) return new Map();
  const rows = readWhatsAppDatabase(path, (db) =>
    sqlAll<{ readonly jid: string; readonly name: string }>(
      db,
      `SELECT ZJID AS jid, ZNAME AS name FROM ZWABIZVERIFIEDNAMEDATA
       WHERE ZJID <> '' AND ZNAME <> ''`,
    ),
  );
  return new Map(
    rows.flatMap(({ jid, name }) => {
      const id = toWhatsAppId(jid);
      return [id, phoneIdByHiddenId.get(id) ?? id].map((one) => [one, name] as const);
    }),
  );
}

/** Changes whenever WhatsApp wrote to its address book or list of businesses. */
export function readWhatsAppContactsStamp(): string {
  return [NUMBERS_FILE, CONTACTS_FILE, BUSINESSES_FILE]
    .map((file) => readDatabaseStamp(whatsAppPath(file)))
    .join(" ");
}

/** Reads the address book again only when WhatsApp changed it. */
function loadContacts(): WhatsAppContacts {
  const stamp = readWhatsAppContactsStamp();
  if (known?.stamp === stamp) return known.contacts;
  const phoneIdByHiddenId = readNumbers(whatsAppPath(NUMBERS_FILE));
  const nameById = readContacts(whatsAppPath(CONTACTS_FILE), phoneIdByHiddenId);
  const businessNameById = readBusinesses(whatsAppPath(BUSINESSES_FILE), phoneIdByHiddenId);
  const contacts = { nameById, phoneIdByHiddenId, businessNameById };
  known = { stamp, contacts };
  return contacts;
}

/** Forgets the address book, once nobody uses WhatsApp in Airdust anymore. */
export function forgetWhatsAppContacts(): void {
  knownWrittenNames.clear();
  known = undefined;
}

/**
 * Lists who is in the address book of WhatsApp by their number. The same list while it is
 * unchanged.
 */
export function readWhatsAppAddressBook(): ReadonlyMap<string, string> {
  return loadContacts().nameById;
}

/** Lists what businesses are called. The same list while it is unchanged. */
export function readWhatsAppBusinessNames(): ReadonlyMap<string, string> {
  return loadContacts().businessNameById;
}

/** Invisible marks WhatsApp puts around a number, so that it reads from left to right. */
const DIRECTION_MARKS_SQL = "char(8234, 8236)";

/** Whether someone is called something else than their number. */
function isRealName(name: string | undefined): name is string {
  return name !== undefined && !NUMBER_RE.test(name);
}

/**
 * The names a chat or group shows for someone, then the one they gave themselves. Some are only
 * their number, the way WhatsApp writes it.
 */
function listWrittenNames(db: WhatsAppDb, ids: ReadonlyArray<string>): ReadonlyArray<string> {
  const rows = sqlAll<{ readonly name: string }>(
    db,
    `WITH ids AS (SELECT value FROM json_each(?)),
     written AS (
       SELECT 1 AS place, ZPARTNERNAME AS name FROM ZWACHATSESSION WHERE ZCONTACTJID IN ids
       UNION ALL SELECT 2, ZCONTACTNAME FROM ZWAGROUPMEMBER WHERE ZMEMBERJID IN ids
       UNION ALL SELECT 3, ZPUSHNAME FROM ZWAPROFILEPUSHNAME WHERE ZJID IN ids)
     SELECT trim(name, ${DIRECTION_MARKS_SQL}) AS name FROM written
     WHERE name <> '' AND name NOT GLOB '*='
     GROUP BY 1 ORDER BY min(place)`,
    JSON.stringify(ids),
  );
  return rows.map(({ name }) => name);
}

/** How long a name from the chats is known, and how long to look again for one that is missing. */
const WRITTEN_NAME_MS = 10 * 60_000;
const MISSING_NAME_MS = 60_000;

const knownWrittenNames = new Map<
  string,
  { readonly names: ReadonlyArray<string>; readonly untilMs: number }
>();

/** Finds the names a chat or group shows for someone, for a while from memory. */
function findWrittenNames(
  db: WhatsAppDb,
  { storeId }: WhatsAppSession,
  ids: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const key = [storeId, ...ids].join(" ");
  const nowMs = performance.now();
  const known = knownWrittenNames.get(key);
  if (known !== undefined && nowMs < known.untilMs) return known.names;
  const names = listWrittenNames(db, ids);
  const keptMs = names.some(isRealName) ? WRITTEN_NAME_MS : MISSING_NAME_MS;
  knownWrittenNames.set(key, { names, untilMs: nowMs + keptMs });
  return names;
}

/**
 * Reads names from the address book of WhatsApp first, then from the Contacts of this Mac, then
 * from the chats themselves. What is only a number gives way to the name of a business. The names
 * WhatsApp does not have in its chats are left out unless they are given. Without those it gives
 * what WhatsApp itself shows, so also a number somebody is saved under.
 */
export function readWhatsAppPeople(
  db: WhatsAppDb,
  session: WhatsAppSession,
  added?: AddedNames,
): WhatsAppPeople {
  const { nameById, phoneIdByHiddenId } = loadContacts();
  const hiddenIdByPhoneId = new Map(
    [...phoneIdByHiddenId].map(([hidden, phone]) => [phone, hidden]),
  );
  if (session.selfHiddenId !== undefined) {
    hiddenIdByPhoneId.set(session.selfId, session.selfHiddenId);
  }
  const names = new Map([[session.selfId, session.name]]);
  const listIds = (id: string) => [id, hiddenIdByPhoneId.get(id) ?? id];
  const findWhatsAppName = (id: string) => {
    const savedNames = listIds(id).flatMap((one) => nameById.get(one) ?? []);
    const realName = added === undefined ? undefined : savedNames.find(isRealName);
    return realName ?? savedNames[0];
  };
  const findSavedName = (id: string) => findWhatsAppName(id) ?? added?.macContacts.get(id);
  const findName = (id: string): string => {
    const ownName = findWhatsAppName(id);
    const savedName =
      added === undefined ? ownName : [ownName, added.macContacts.get(id)].find(isRealName);
    if (savedName !== undefined) return savedName;
    const writtenNames = findWrittenNames(db, session, listIds(id));
    const writtenName = writtenNames.find(isRealName);
    if (writtenName !== undefined) return writtenName;
    const number = findSavedName(id) ?? writtenNames[0] ?? describePhone(id);
    return added?.businesses.get(id) ?? number ?? UNNAMED_PERSON;
  };
  const nameOf = (id: string): string => {
    const name = names.get(id) ?? findName(id);
    names.set(id, name);
    return name;
  };
  return {
    listIds,
    findAddedName: (id) => {
      const name = nameOf(id);
      if (name === findWhatsAppName(id)) return undefined;
      const addedNames = [added?.macContacts.get(id), added?.businesses.get(id)];
      return addedNames.includes(name) ? name : undefined;
    },
    isSaved: (id) => id === session.selfId || findSavedName(id) !== undefined,
    idOf: (jid) => {
      const id = toWhatsAppId(jid);
      return id === session.selfHiddenId ? session.selfId : (phoneIdByHiddenId.get(id) ?? id);
    },
    nameOf,
  };
}
