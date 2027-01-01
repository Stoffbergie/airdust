// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { reportSyncError } from "../../sync/syncAllProviders.ts";
import {
  forgetOtherPeople,
  renameChatPeople,
  saveChatPeople,
} from "../chat/store/people/storedChatPeople.ts";
import type { ChatProblemKind } from "../chat/sync/chatProblem.ts";
import {
  type ChatAccountJob,
  type ChatSourceJobs,
  isChatAccountOn,
  syncChatSource,
} from "../chat/sync/chatSourceSync.ts";
import { type AddedNames, forgetAddedNames, readAddedNames } from "./addedNames.ts";
import { createWhatsAppDriver } from "./whatsappDriver.ts";
import {
  forgetWhatsAppStore,
  hasWhatsAppChats,
  mayReadWhatsApp,
  readWhatsAppChats,
  readWhatsAppSession,
  type WhatsAppSession,
} from "./whatsappFolder.ts";
import { describePhone } from "./whatsappIds.ts";
import { forgetWhatsAppChats } from "./whatsappListing.ts";
import { forgetWatchedMessages } from "./whatsappPages.ts";
import {
  forgetWhatsAppContacts,
  readWhatsAppAddressBook,
  readWhatsAppPeople,
} from "./whatsappPeople.ts";
import { keepWhatsAppOpen, stopFollowingWhatsApp } from "./window/whatsappApp.ts";
import { lookAtSendMeans } from "./window/whatsappWays.ts";

interface WhatsAppUnlockResult {
  readonly ok: boolean;
  readonly problem?: ChatProblemKind | undefined;
  readonly error?: string | undefined;
}

/** What is kept with the account, to notice when WhatsApp starts over. */
interface AccountMeta {
  readonly storeId?: string | undefined;
  readonly startedOverAtMs?: number | undefined;
}

let isWanted = false;
let savedAddressBook:
  | {
      readonly accountId: string;
      readonly names: ReadonlyMap<string, string>;
      readonly added: AddedNames;
    }
  | undefined;

export function isWhatsAppUnlocked(): boolean {
  return isWanted;
}

/** Stops reading WhatsApp, and forgets what was read from it. */
export function lockWhatsApp(): void {
  isWanted = false;
  savedAddressBook = undefined;
  stopFollowingWhatsApp();
  forgetWhatsAppChats();
  forgetWatchedMessages();
  forgetWhatsAppContacts();
  forgetAddedNames();
  forgetWhatsAppStore();
}

/** Finds who is signed in, or why that is not known. */
function findSession(): {
  readonly session?: WhatsAppSession | undefined;
  readonly missingProblem: ChatProblemKind;
} {
  if (!mayReadWhatsApp()) return { missingProblem: "denied" };
  try {
    return { session: readWhatsAppSession(), missingProblem: "signed_out" };
  } catch (err) {
    reportSyncError("whatsapp", err);
    return { missingProblem: "unreachable" };
  }
}

/** Starts reading WhatsApp. Needs no key: Airdust may see its folder with Full Disk Access. */
export async function unlockWhatsApp(): Promise<WhatsAppUnlockResult> {
  isWanted = true;
  if (!mayReadWhatsApp()) {
    const error = "Turn on Full Disk Access for Airdust first.";
    return { ok: false, problem: "denied", error };
  }
  if (!hasWhatsAppChats()) {
    const error = "WhatsApp was not found on this Mac.";
    return { ok: false, problem: "signed_out", error };
  }
  const { session, missingProblem: problem } = findSession();
  if (session !== undefined) {
    void lookAtSendMeans();
    return { ok: true };
  }
  const error =
    problem === "unreachable"
      ? "WhatsApp cannot be read right now. Open it and try again."
      : "Open WhatsApp and sign in first.";
  return { ok: false, problem, error };
}

/** Notes when WhatsApp has another database than the last time. */
function readAccountMeta(store: StoreDb, session: WhatsAppSession): AccountMeta {
  const sql = `SELECT meta_json FROM accounts WHERE id = ?`;
  const row = sqlGet<{ readonly meta_json: string }>(store.db, sql, session.accountId);
  const known = parseJsonSafe<AccountMeta>(row?.meta_json, {});
  const hasStartedOver = known.storeId !== undefined && known.storeId !== session.storeId;
  return {
    storeId: session.storeId,
    startedOverAtMs: hasStartedOver ? Date.now() : known.startedOverAtMs,
  };
}

/** Lists the one account that WhatsApp is signed in to on this Mac. */
export function listWhatsAppJobs(store: StoreDb): ChatSourceJobs {
  const { session, missingProblem } = findSession();
  if (session === undefined) return { source: "whatsapp", jobs: [], missingProblem };
  const meta = readAccountMeta(store, session);
  const { startedOverAtMs = 0 } = meta;
  return {
    source: "whatsapp",
    missingProblem,
    jobs: [
      {
        account: {
          id: session.accountId,
          source: "whatsapp",
          displayName: `WhatsApp (${session.phone})`,
          label: "WhatsApp",
          address: session.phone,
          isPersonal: true,
          enabled: true,
          metaJson: JSON.stringify(meta),
        },
        driver: createWhatsAppDriver(store, { session, startedOverAtMs }),
      },
    ],
  };
}

/** Lists people with a saved or added name, by what their chats call them. */
function readShownNames(
  session: WhatsAppSession,
  savedNames: ReadonlyMap<string, string>,
  added: AddedNames,
): ReadonlyMap<string, string> {
  const personIds = new Set(
    [savedNames, added.macContacts, added.businesses].flatMap((names) => [...names.keys()]),
  );
  return readWhatsAppChats(session, (db) => {
    const people = readWhatsAppPeople(db, session, added);
    return new Map([...personIds].map((personId) => [personId, people.nameOf(personId)]));
  });
}

/** Keeps who is in the address book, so a chat can be started with them. Tells whether it changed. */
function saveAddressBook(store: StoreDb, { account, driver }: ChatAccountJob): boolean {
  if (!isWanted || !isChatAccountOn(store, account.id)) return false;
  const names = readWhatsAppAddressBook();
  const { session } = findSession();
  if (session?.accountId !== account.id) return false;
  const added = readAddedNames(session);
  const isSame = savedAddressBook?.names === names && savedAddressBook.added === added;
  if (isSame && savedAddressBook?.accountId === account.id) return false;
  const shownNames = readShownNames(session, names, added);
  const people = [...names].map(([personId, savedName]) => ({
    personId,
    name: driver.isSelf(personId) ? savedName : (shownNames.get(personId) ?? savedName),
    role: describePhone(personId) ?? "",
    email: "",
    isSelf: driver.isSelf(personId),
    isBot: false,
  }));
  const reachable = people.filter(({ role }) => role !== "");
  const hasChanged = store.transaction(() => {
    const hasNew = saveChatPeople(store.db, account.id, reachable, Date.now());
    const personIds = reachable.map(({ personId }) => personId);
    const hasRenamed = renameChatPeople(store.db, account.id, [...shownNames]);
    return forgetOtherPeople(store.db, account.id, personIds) || hasNew || hasRenamed;
  });
  savedAddressBook = { accountId: account.id, names, added };
  return hasChanged;
}

/** Brings what is new in WhatsApp on this Mac into Airdust. */
export async function syncLiveWhatsApp(store: StoreDb, onChanged?: () => void): Promise<void> {
  if (!isWanted) return;
  const found = listWhatsAppJobs(store);
  if (found.jobs.some(({ account }) => isChatAccountOn(store, account.id))) {
    void keepWhatsAppOpen();
  }
  await syncChatSource(store, found, onChanged);
  if (!found.jobs.some((job) => saveAddressBook(store, job))) return;
  store.bumpRevision();
  onChanged?.();
}
