// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { readMacContactNames } from "./macContacts.ts";
import { listKeptChatIds, listWhatsAppChats, type WhatsAppChat } from "./whatsappChats.ts";
import { readDatabaseStamp } from "./whatsappDatabase.ts";
import {
  readWhatsAppChats,
  requireWhatsAppAccess,
  whatsAppChatsPath,
  type WhatsAppSession,
} from "./whatsappFolder.ts";
import { readWhatsAppContactsStamp, readWhatsAppPeople } from "./whatsappPeople.ts";

/** The chats of WhatsApp by the id they have in Airdust. */
type WhatsAppChatsById = ReadonlyMap<string, WhatsAppChat>;

interface LastListing {
  readonly key: string;
  readonly macContactNames: ReadonlyMap<string, string>;
  readonly chats: WhatsAppChatsById;
  /** Chats that are locked or hidden in WhatsApp. */
  readonly keptIds: ReadonlySet<string>;
  /** When the first muted chat makes itself heard again. */
  readonly endsAtMs: number;
}

const lastListings = new Map<string, LastListing>();

/** Forgets which chats there are, once nobody uses WhatsApp in Airdust anymore. */
export function forgetWhatsAppChats(): void {
  lastListings.clear();
}

function readWorkspaceName(store: StoreDb, accountId: string): string {
  const sql = `SELECT label FROM accounts WHERE id = ?`;
  return sqlGet<{ readonly label: string }>(store.db, sql, accountId)?.label || "WhatsApp";
}

function listStoredIds(store: StoreDb, accountId: string): ReadonlySet<string> {
  const sql = `SELECT external_id AS id FROM containers WHERE account_id = ?`;
  return new Set(sqlAll<{ readonly id: string }>(store.db, sql, accountId).map(({ id }) => id));
}

/** Reads the chats, from memory while WhatsApp wrote nothing since and no muted chat is due. */
export function readWhatsAppListing(store: StoreDb, session: WhatsAppSession): LastListing {
  const { accountId } = session;
  const workspaceName = readWorkspaceName(store, accountId);
  requireWhatsAppAccess();
  const stamps = [readDatabaseStamp(whatsAppChatsPath()), readWhatsAppContactsStamp()];
  const key = [workspaceName, session.storeId, ...stamps].join(" ");
  const macContactNames = readMacContactNames(session);
  const last = lastListings.get(accountId);
  const isSame = last?.key === key && last.macContactNames === macContactNames;
  if (isSame && Date.now() < last.endsAtMs) return last;
  const storedIds = listStoredIds(store, accountId);
  const { chats, keptIds } = readWhatsAppChats(session, (db) => {
    const people = readWhatsAppPeople(db, session, macContactNames);
    return {
      chats: listWhatsAppChats(db, people, { accountId, workspaceName }, storedIds),
      keptIds: listKeptChatIds(db, people),
    };
  });
  const muteEndsMs = [...chats.values()].map(({ mutedUntilMs }) => mutedUntilMs);
  const endsAtMs = Math.min(...muteEndsMs.filter((ms) => ms > Date.now()));
  const listing = { key, macContactNames, chats, keptIds, endsAtMs };
  lastListings.set(accountId, listing);
  return listing;
}

export function listWhatsAppChatsNow(store: StoreDb, session: WhatsAppSession): WhatsAppChatsById {
  return readWhatsAppListing(store, session).chats;
}

/** Finds a chat by its id in Airdust, unless WhatsApp does not have it. */
export function findWhatsAppChat(
  store: StoreDb,
  session: WhatsAppSession,
  externalId: string,
): WhatsAppChat | undefined {
  return listWhatsAppChatsNow(store, session).get(externalId);
}

/**
 * Finds the id a chat is listed under now, unless WhatsApp does not show it. It is another one once
 * two chats turned out to be with the same person.
 */
export function findListedChatId(
  store: StoreDb,
  session: WhatsAppSession,
  externalId: string,
): string | undefined {
  const chats = listWhatsAppChatsNow(store, session);
  if (chats.has(externalId)) return externalId;
  const merged = [...chats.values()].find(({ chatIds }) => chatIds.includes(externalId));
  return merged?.listed.container.externalId;
}
