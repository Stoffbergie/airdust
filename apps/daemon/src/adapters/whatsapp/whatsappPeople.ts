// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { UNNAMED_PERSON } from "../chatMessage.ts";
import { readDatabaseStamp, readWhatsAppDatabase, type WhatsAppDb } from "./whatsappDatabase.ts";
import { whatsAppPath, type WhatsAppSession } from "./whatsappFolder.ts";
import { describePhone, toWhatsAppId } from "./whatsappIds.ts";

const NUMBERS_FILE = "LID.sqlite";
const CONTACTS_FILE = "ContactsV2.sqlite";

/** What the address book of WhatsApp says. */
interface WhatsAppContacts {
  readonly nameById: ReadonlyMap<string, string>;
  /** The number behind an id that hides it, as far as WhatsApp knows. */
  readonly phoneIdByHiddenId: ReadonlyMap<string, string>;
}

/** Tells people apart and what they are called. */
export interface WhatsAppPeople {
  /** One id for one person, whichever of the two WhatsApp wrote down. */
  readonly idOf: (jid: string) => string;
  readonly nameOf: (id: string) => string;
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
    if (hidden !== "") nameById.set(toHiddenId(hidden), name);
  }
  return nameById;
}

/** Changes whenever WhatsApp wrote to its address book. */
export function readWhatsAppContactsStamp(): string {
  return [NUMBERS_FILE, CONTACTS_FILE]
    .map((file) => readDatabaseStamp(whatsAppPath(file)))
    .join(" ");
}

/** Reads the address book again only when WhatsApp changed it. */
function loadContacts(): WhatsAppContacts {
  const stamp = readWhatsAppContactsStamp();
  if (known?.stamp === stamp) return known.contacts;
  const phoneIdByHiddenId = readNumbers(whatsAppPath(NUMBERS_FILE));
  const nameById = readContacts(whatsAppPath(CONTACTS_FILE), phoneIdByHiddenId);
  const contacts = { nameById, phoneIdByHiddenId };
  known = { stamp, contacts };
  return contacts;
}

/** Forgets the address book, once nobody uses WhatsApp in Airdust anymore. */
export function forgetWhatsAppContacts(): void {
  known = undefined;
}

/**
 * Lists who is in the address book of WhatsApp by their number. The same list while it is
 * unchanged.
 */
export function readWhatsAppAddressBook(): ReadonlyMap<string, string> {
  return loadContacts().nameById;
}

/** The name a chat or group shows for someone, or the one they gave themselves. Never a number. */
function findWrittenName(db: WhatsAppDb, id: string): string | undefined {
  const row = sqlGet<{ readonly name: string }>(
    db,
    `SELECT name FROM (
       SELECT ZPARTNERNAME AS name FROM ZWACHATSESSION WHERE ZCONTACTJID = ?1
       UNION ALL SELECT ZCONTACTNAME FROM ZWAGROUPMEMBER WHERE ZMEMBERJID = ?1
       UNION ALL SELECT ZPUSHNAME FROM ZWAPROFILEPUSHNAME WHERE ZJID = ?1)
     WHERE name <> '' AND name NOT GLOB '+[0-9]*' AND name NOT GLOB '*=' LIMIT 1`,
    id,
  );
  return row?.name;
}

/** Reads names from the address book first, then from the chats themselves. */
export function readWhatsAppPeople(db: WhatsAppDb, session: WhatsAppSession): WhatsAppPeople {
  const { nameById, phoneIdByHiddenId } = loadContacts();
  const hiddenIdByPhoneId = new Map(
    [...phoneIdByHiddenId].map(([hidden, phone]) => [phone, hidden]),
  );
  if (session.selfHiddenId !== undefined) {
    hiddenIdByPhoneId.set(session.selfId, session.selfHiddenId);
  }
  const names = new Map([[session.selfId, session.name]]);
  const findName = (id: string): string => {
    const hiddenId = hiddenIdByPhoneId.get(id);
    const written = () => findWrittenName(db, id) ?? (hiddenId && findWrittenName(db, hiddenId));
    return nameById.get(id) ?? written() ?? describePhone(id) ?? UNNAMED_PERSON;
  };
  return {
    listIds: (id) => [id, hiddenIdByPhoneId.get(id) ?? id],
    idOf: (jid) => {
      const id = toWhatsAppId(jid);
      return id === session.selfHiddenId ? session.selfId : (phoneIdByHiddenId.get(id) ?? id);
    },
    nameOf: (id) => {
      const name = names.get(id) ?? findName(id);
      names.set(id, name);
      return name;
    },
  };
}
