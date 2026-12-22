import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "./envelopeReader.ts";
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

/** The difference between the store and Apple Mail's index. */
export interface MailSyncPlan {
  readonly ingest: ReadonlyArray<MailEnvelopeRecord>;
  readonly reflag: ReadonlyArray<{ readonly id: string; readonly flagsMask: number }>;
  readonly removedIds: ReadonlyArray<string>;
}

export function readStoredMailRows(store: StoreDb): Array<StoredMailRow> {
  return sqlAll<StoredMailRow>(
    store.db,
    `SELECT id, external_id, account_id, thread_id, global_key, sender_name, sender_email,
            created_at, subject, snippet, flags_mask, body_ref
     FROM items WHERE source = 'mail' AND kind = 'mail'`,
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

/** Works out which stored messages Apple Mail has added, changed or dropped. */
export function planMailSync(
  storedRows: ReadonlyArray<StoredMailRow>,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  options: {
    readonly isFixture: boolean;
    readonly ownAddressOf: (accountId: string) => string;
    readonly locateBody: (env: MailEnvelopeRecord) => string | undefined;
    readonly isBodyComplete: (env: MailEnvelopeRecord, bodyRef: string | null) => boolean;
  },
): MailSyncPlan {
  const storedByRowId = new Map(storedRows.map((row) => [row.external_id, row]));
  const ingest: Array<MailEnvelopeRecord> = [];
  const reflag: Array<{ readonly id: string; readonly flagsMask: number }> = [];
  for (const env of envelopes) {
    const stored = storedByRowId.get(String(env.rowId));
    const { threadId } = makeThreadAndInboxIds(env, options.isFixture);
    if (stored === undefined || !hasSameContent(stored, env, threadId)) {
      ingest.push(env);
      continue;
    }
    if (!options.isBodyComplete(env, stored.body_ref)) {
      const bodyRef = options.locateBody(env);
      if (bodyRef !== undefined && bodyRef !== stored.body_ref) {
        ingest.push(env);
        continue;
      }
    }
    const flagsMask = mailFlagsMask(env, options.ownAddressOf(env.accountId));
    if (flagsMask !== stored.flags_mask) reflag.push({ id: stored.id, flagsMask });
  }
  const keptRowIds = new Set(envelopes.map((env) => String(env.rowId)));
  const removedIds = storedRows
    .filter((row) => !keptRowIds.has(row.external_id))
    .map((row) => row.id);
  return { ingest, reflag, removedIds };
}
