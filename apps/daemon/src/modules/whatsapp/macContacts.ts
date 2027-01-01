// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { sqlAll } from "../../store/queryRows.ts";
import { reportSyncError } from "../../sync/syncAllProviders.ts";
import { readDatabaseStamp, readWhatsAppDatabase } from "./whatsappDatabase.ts";
import type { WhatsAppSession } from "./whatsappFolder.ts";

const DATABASE_FILE = "AddressBook-v22.abcddb";
/** The code of a country at the start of a full number. Those of three digits are what remains. */
const COUNTRY_CODE_RE = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})/;

/** Someone by the id WhatsApp has for their number. */
type NamedPerson = readonly [id: string, name: string];

interface ReadDatabase {
  readonly ownNumber: string;
  readonly stamp: string;
  readonly people: ReadonlyArray<NamedPerson>;
}

const NOBODY: ReadonlyArray<NamedPerson> = [];

const readDatabases = new Map<string, ReadDatabase>();
let known: {
  readonly lists: ReadonlyArray<ReadonlyArray<NamedPerson>>;
  readonly names: ReadonlyMap<string, string>;
} = { lists: [], names: new Map() };

function listFolders(path: string): ReadonlyArray<string> {
  if (!NodeFS.existsSync(path)) return [];
  try {
    return NodeFS.readdirSync(path).map((name) => NodePath.join(path, name));
  } catch (err) {
    reportSyncError("contacts", err);
    return [];
  }
}

/** Lists the databases of the Contacts app, which has one of its own for every account. */
function listDatabases(): ReadonlyArray<string> {
  const folder = NodePath.join(NodeOS.homedir(), "Library", "Application Support", "AddressBook");
  const sources = NodePath.join(folder, "Sources");
  return [folder, ...listFolders(sources)]
    .map((path) => NodePath.join(path, DATABASE_FILE))
    .filter((path) => NodeFS.existsSync(path));
}

/**
 * Writes a number the way WhatsApp does, with the code of its country. One without a code is taken
 * to be from the same country as the person's own.
 */
function toFullNumber(written: string, ownNumber: string): string {
  const dialled = written.replaceAll(/[^\d+]/g, "");
  if (/^(?:\+|00)/.test(dialled)) return dialled.replace(/^(?:\+|00)/, "");
  const [countryCode = ""] = COUNTRY_CODE_RE.exec(ownNumber) ?? [];
  const hasCode = !dialled.startsWith("0") && dialled.length === ownNumber.length;
  return hasCode ? dialled : `${countryCode}${dialled.replace(/^0/, "")}`;
}

function readPeople(path: string, ownNumber: string): ReadonlyArray<NamedPerson> {
  const rows = readWhatsAppDatabase(path, (db) =>
    sqlAll<{ readonly phone: string; readonly name: string }>(
      db,
      `SELECT * FROM (
         SELECT p.ZFULLNUMBER AS phone, COALESCE(
           NULLIF(trim(COALESCE(r.ZFIRSTNAME, '') || ' ' || COALESCE(r.ZLASTNAME, '')), ''),
           r.ZORGANIZATION) AS name
         FROM ZABCDPHONENUMBER p JOIN ZABCDRECORD r ON r.Z_PK = p.ZOWNER)
       WHERE phone <> '' AND name <> ''`,
    ),
  );
  return rows.map(({ phone, name }) => [`${toFullNumber(phone, ownNumber)}@s.whatsapp.net`, name]);
}

/** Reads one database again only when it changed. Keeps to what it had while it cannot be read. */
function loadPeople(path: string, ownNumber: string): ReadonlyArray<NamedPerson> {
  const last = readDatabases.get(path);
  const lastPeople = last?.ownNumber === ownNumber ? last.people : undefined;
  try {
    const stamp = readDatabaseStamp(path);
    if (lastPeople !== undefined && last?.stamp === stamp) return lastPeople;
    const people = readPeople(path, ownNumber);
    readDatabases.set(path, { ownNumber, stamp, people });
    return people;
  } catch (err) {
    reportSyncError("contacts", err);
    return lastPeople ?? NOBODY;
  }
}

/** Forgets the names, once nobody uses WhatsApp in Airdust anymore. */
export function forgetMacContacts(): void {
  readDatabases.clear();
  known = { lists: [], names: new Map() };
}

/**
 * Reads who is saved in the Contacts app of this Mac, which WhatsApp may not know about. The same
 * list while it is unchanged.
 */
export function readMacContactNames({
  phone,
}: Pick<WhatsAppSession, "phone">): ReadonlyMap<string, string> {
  const ownNumber = phone.replace("+", "");
  const lists = listDatabases().map((path) => loadPeople(path, ownNumber));
  const isSame =
    lists.length === known.lists.length && lists.every((list, i) => list === known.lists[i]);
  if (!isSame) known = { lists, names: new Map(lists.flat()) };
  return known.names;
}
