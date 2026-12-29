// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { sqlAll } from "../../store/queryRows.ts";
import { reportSyncError } from "../syncAllProviders.ts";
import { readDatabaseStamp, readWhatsAppDatabase } from "./whatsappDatabase.ts";
import type { WhatsAppSession } from "./whatsappFolder.ts";

const DATABASE_FILE = "AddressBook-v22.abcddb";
const LONGEST_COUNTRY_CODE = 3;

/** Names by the id WhatsApp has for a number. */
type NamesById = ReadonlyMap<string, string>;

const NOBODY: NamesById = new Map();

let known: { readonly key: string; readonly names: NamesById } | undefined;

/** Lists the databases of the Contacts app, which has one of its own for every account. */
function listDatabases(): ReadonlyArray<string> {
  const folder = NodePath.join(NodeOS.homedir(), "Library", "Application Support", "AddressBook");
  const sources = NodePath.join(folder, "Sources");
  const accounts = NodeFS.existsSync(sources) ? NodeFS.readdirSync(sources) : [];
  return [folder, ...accounts.map((account) => NodePath.join(sources, account))]
    .map((path) => NodePath.join(path, DATABASE_FILE))
    .filter((path) => NodeFS.existsSync(path));
}

/**
 * Writes a number the way WhatsApp does, with the code of its country. One without a code is taken
 * to be from the same country as the person's own.
 */
function toFullNumber(written: string, ownNumber: string): string | undefined {
  const dialled = written.replaceAll(/[^\d+]/g, "");
  if (/^(?:\+|00)/.test(dialled)) return dialled.replace(/^(?:\+|00)/, "");
  const local = dialled.replace(/^0/, "");
  const codeLength = ownNumber.length - local.length;
  if (codeLength < 0 || codeLength > LONGEST_COUNTRY_CODE) return undefined;
  return `${ownNumber.slice(0, codeLength)}${local}`;
}

function readNames(path: string, ownNumber: string): ReadonlyArray<readonly [string, string]> {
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
  return rows.flatMap(({ phone, name }) => {
    const number = toFullNumber(phone, ownNumber);
    return number === undefined ? [] : [[`${number}@s.whatsapp.net`, name] as const];
  });
}

/** Forgets the names, once nobody uses WhatsApp in Airdust anymore. */
export function forgetMacContacts(): void {
  known = undefined;
}

/**
 * Reads who is saved in the Contacts app of this Mac, which WhatsApp may not know about. The same
 * list while it is unchanged or cannot be read.
 */
export function readMacContactNames({ phone }: Pick<WhatsAppSession, "phone">): NamesById {
  try {
    const paths = listDatabases();
    const key = [phone, ...paths.map(readDatabaseStamp)].join(" ");
    if (known?.key === key) return known.names;
    const names = new Map(paths.flatMap((path) => readNames(path, phone.replace("+", ""))));
    known = { key, names };
    return names;
  } catch (err) {
    reportSyncError("contacts", err);
    return known?.names ?? NOBODY;
  }
}
