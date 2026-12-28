// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ChatProblemKind } from "../chatProblem.ts";
import { type ChatSourceJobs, syncChatSource } from "../chatSourceSync.ts";
import { reportSyncError } from "../syncAllProviders.ts";
import { createWhatsAppDriver, forgetWhatsAppChats } from "./whatsappDriver.ts";
import {
  forgetWhatsAppStore,
  hasWhatsAppChats,
  mayReadWhatsApp,
  readWhatsAppSession,
  type WhatsAppSession,
} from "./whatsappFolder.ts";
import { forgetWhatsAppContacts } from "./whatsappPeople.ts";
import { findSendShortcut } from "./whatsappShortcut.ts";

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

export function isWhatsAppUnlocked(): boolean {
  return isWanted;
}

/** Stops reading WhatsApp, and forgets what was read from it. */
export function lockWhatsApp(): void {
  isWanted = false;
  forgetWhatsAppChats();
  forgetWhatsAppContacts();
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
    void findSendShortcut();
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

/** Brings what is new in WhatsApp on this Mac into Airdust. */
export async function syncLiveWhatsApp(store: StoreDb, onChanged?: () => void): Promise<void> {
  if (isWanted) await syncChatSource(store, listWhatsAppJobs(store), onChanged);
}
