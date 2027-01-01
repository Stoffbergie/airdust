import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { listParts, readInParts } from "../reading/readInParts.ts";
import { mailFlagsMask } from "./mailIngest.ts";
import { makeThreadAndInboxIds } from "./mailSyncHelpers.ts";

/** What the store holds for one synced message, as far as Apple Mail's index can change it. */
export interface StoredMailRow {
  readonly id: string;
  readonly external_id: string;
  readonly account_id: string;
  readonly thread_id: string;
  readonly global_key: string;
  readonly sender_name: string;
  readonly sender_email: string;
  readonly created_at: number;
  readonly subject: string;
  readonly snippet: string;
  readonly flags_mask: number;
  readonly body_ref: string | null;
}

/**
 * The difference between the store and Apple Mail's index. Messages in `added` have a number the
 * store does not hold yet. Messages to `reread` are the same as before and only have their file
 * read again, if Mail keeps one other than `bodyRef`.
 */
export interface MailSyncPlan {
  readonly added: ReadonlyArray<MailEnvelopeRecord>;
  readonly changed: ReadonlyArray<MailEnvelopeRecord>;
  readonly reread: ReadonlyArray<{
    readonly env: MailEnvelopeRecord;
    readonly bodyRef: string | null;
  }>;
  readonly reflag: ReadonlyArray<{ readonly id: string; readonly flagsMask: number }>;
  readonly removedIds: ReadonlyArray<string>;
}

/** Reads every stored message in steps, oldest first. */
export function* readStoredMailRows(store: StoreDb): Generator<void, Array<StoredMailRow>> {
  const rows = sqlAll<{ readonly rowid: number }>(
    store.db,
    `SELECT rowid FROM items WHERE source = 'mail' ORDER BY created_at`,
  );
  const rowids = rows.map(({ rowid }) => rowid);
  return yield* readInParts(rowids, (part) =>
    sqlAll<StoredMailRow>(
      store.db,
      `SELECT i.id, external_id, account_id, thread_id, global_key, sender_name, sender_email,
              created_at, subject, snippet, flags_mask, body_ref
       FROM json_each(?) part CROSS JOIN items i ON i.rowid = part.value
       WHERE source = 'mail' AND kind = 'mail'`,
      JSON.stringify(part),
    ),
  );
}

function hasSameContent(stored: StoredMailRow, env: MailEnvelopeRecord, threadId: string): boolean {
  return (
    stored.global_key === env.rfcMessageId &&
    stored.account_id === env.accountId &&
    stored.thread_id === threadId &&
    stored.sender_email === env.senderEmail &&
    stored.sender_name === env.senderName &&
    stored.created_at === env.dateReceivedMs &&
    stored.subject === env.subject &&
    (env.summary === "" || stored.snippet === env.summary)
  );
}

/** Works out in steps which stored messages Apple Mail has added, changed or dropped. */
export function* planMailSync(
  storedRows: ReadonlyArray<StoredMailRow>,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  options: {
    readonly isFixture: boolean;
    readonly isOutdated: boolean;
    readonly isBodyComplete: (env: MailEnvelopeRecord, bodyRef: string | null) => boolean;
  },
): Generator<void, MailSyncPlan> {
  const storedByRowId = new Map(storedRows.map((row) => [row.external_id, row]));
  const added: Array<MailEnvelopeRecord> = [];
  const changed: Array<MailEnvelopeRecord> = [];
  const reread: Array<{ readonly env: MailEnvelopeRecord; readonly bodyRef: string | null }> = [];
  const reflag: Array<{ readonly id: string; readonly flagsMask: number }> = [];
  const compare = (env: MailEnvelopeRecord): void => {
    const stored = storedByRowId.get(String(env.rowId));
    const { threadId } = makeThreadAndInboxIds(env, options.isFixture);
    if (stored === undefined) {
      added.push(env);
      return;
    }
    if (!hasSameContent(stored, env, threadId)) {
      changed.push(env);
      return;
    }
    if (options.isOutdated) reread.push({ env, bodyRef: null });
    else if (!options.isBodyComplete(env, stored.body_ref)) {
      reread.push({ env, bodyRef: stored.body_ref });
    }
    const flagsMask = mailFlagsMask(env);
    if (flagsMask !== stored.flags_mask) reflag.push({ id: stored.id, flagsMask });
  };
  for (const part of listParts(envelopes)) {
    part.forEach(compare);
    yield;
  }
  const keptRowIds = new Set(envelopes.map((env) => String(env.rowId)));
  const removedIds = storedRows
    .filter((row) => !keptRowIds.has(row.external_id))
    .map((row) => row.id);
  return { added, changed, reread, reflag, removedIds };
}
