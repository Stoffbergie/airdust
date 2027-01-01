import { type KeptToneView, LONGEST_TONE } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

interface ToneQuestion {
  /** The account they are written to from. A chat is in only one, so it does without. */
  readonly accountId: string | undefined;
  readonly receivers: ReadonlyArray<string>;
}

/** Finds what the person said about how they talk in a chat or to some mail addresses. */
export function findKeptTones(
  store: StoreDb,
  { accountId, receivers }: ToneQuestion,
): ReadonlyArray<KeptToneView> {
  return sqlAll<KeptToneView>(
    store.db,
    `SELECT account_id AS accountId, receiver, words FROM receiver_tones
     WHERE account_id = coalesce(?, account_id)
       AND receiver IN (SELECT value FROM json_each(?)) ORDER BY receiver`,
    accountId ?? null,
    JSON.stringify(receivers),
  );
}

/** Changes what the person said before, or forgets it when there are no words. */
export function changeKeptTone(store: StoreDb, { accountId, receiver, words }: KeptToneView): void {
  const text = words.trim();
  if (text.length > LONGEST_TONE) throw new KnownFailure("This is too long");
  if (text === "") {
    store.db
      .prepare(`DELETE FROM receiver_tones WHERE account_id = ? AND receiver = ?`)
      .run(accountId, receiver);
  } else {
    store.db
      .prepare(
        `INSERT OR REPLACE INTO receiver_tones(account_id, receiver, words) VALUES (?, ?, ?)`,
      )
      .run(accountId, receiver, text);
  }
  store.bumpRevision();
}
