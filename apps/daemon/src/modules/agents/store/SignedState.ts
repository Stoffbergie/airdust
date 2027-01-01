import { parseJsonSafe } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { loadKept, saveKept } from "../../notifications/store/NotificationState.ts";
import { computeHmac, isSignedWith } from "./macKey.ts";

interface SignedText {
  readonly text?: unknown;
  readonly mac?: unknown;
}

function describeForSigning(id: string, text: string): string {
  return JSON.stringify(["kept", id, text]);
}

/** Keeps something for the next start, signed so that nothing but Airdust can change it. */
export function saveSigned(store: StoreDb, id: string, kept: object): void {
  const text = JSON.stringify(kept);
  const mac = computeHmac(store.requireMacSecret(), describeForSigning(id, text));
  saveKept(store, id, { text, mac });
}

/** Reads what was kept signed, or the fallback when anything but Airdust changed it. */
export function loadSigned<Kept>(store: StoreDb, id: string, fallback: Kept): Kept {
  const { text, mac } = loadKept<SignedText | null>(store, id, null) ?? {};
  if (typeof text !== "string" || typeof mac !== "string") return fallback;
  const isOwn = isSignedWith(store.requireMacSecret(), describeForSigning(id, text), mac);
  return isOwn ? parseJsonSafe<Kept>(text, fallback) : fallback;
}
