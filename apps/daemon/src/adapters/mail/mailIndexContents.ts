// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  BACKGROUND_LOCK_WAIT_MS,
  type MailEnvelopeRecord,
  readMailEnvelopes,
  readMailStoreUuid,
  readNewestRowId,
} from "./envelopeReader.ts";
import { discoverMailFolders } from "./mailFolders.ts";
import type { StoredMailIdentity } from "./mailIdentity.ts";
import { discoverAppleMailAccounts, type ResolvedAppleMailAccount } from "./mailMetadata.ts";
import { mailboxDirectory, resolveEmlxPath } from "./mailPaths.ts";
import type { StoredMailRow } from "./mailSyncPlan.ts";
import { readEnvelopeIndexInSteps } from "./sharedEnvelopeIndex.ts";

/** What one pass over Apple Mail's index found, and how to reach the message files. */
export interface MailIndexContents {
  readonly accounts: ReadonlyMap<string, ResolvedAppleMailAccount>;
  readonly envelopes: ReadonlyArray<MailEnvelopeRecord>;
  readonly newestRowId: number;
  /** When Apple Mail had last written to its index before it was read. */
  readonly writtenAt: number;
  /** What the folder list shows, to notice a change to it. */
  readonly folders: string;
  readonly locateBody: (env: MailEnvelopeRecord) => string | undefined;
  /** Whether a stored file is the whole message, in the mailbox the message is in now. */
  readonly isBodyComplete: (env: MailEnvelopeRecord, bodyRef: string | null) => boolean;
}

/** Reads accounts and messages from Apple Mail's index in steps, then lets go of the file. */
export function* readMailIndex(
  found: {
    readonly versionRoot: string;
    readonly indexPath: string;
    readonly mailRoot: string | undefined;
  },
  storedRows: ReadonlyArray<StoredMailIdentity>,
  awaited: ReadonlyArray<StoredMailIdentity>,
): Generator<void, MailIndexContents> {
  const writtenAt = readIndexWrittenAt(found.indexPath);
  const contents = yield* readEnvelopeIndexInSteps(
    found.indexPath,
    function* (db) {
      const accounts = discoverAppleMailAccounts(db);
      yield;
      const envelopes = yield* readMailEnvelopes(db, storedRows, awaited);
      return {
        accounts,
        envelopes,
        newestRowId: readNewestRowId(db),
        storeUuid: readMailStoreUuid(db),
      };
    },
    BACKGROUND_LOCK_WAIT_MS,
  );
  const { accounts, envelopes, newestRowId, storeUuid } = contents;
  const bodyFolders = new Map<string, string>();
  const bodyFolderOf = (mailboxUrl: string): string => {
    const known = bodyFolders.get(mailboxUrl);
    if (known !== undefined) return known;
    const mailbox = mailboxDirectory(mailboxUrl);
    const folder = NodePath.join(found.versionRoot, mailbox, storeUuid, NodePath.sep);
    bodyFolders.set(mailboxUrl, folder);
    return folder;
  };
  return {
    accounts,
    envelopes,
    newestRowId,
    writtenAt,
    folders: JSON.stringify(discoverMailFolders(found.mailRoot)),
    locateBody: (env) =>
      resolveEmlxPath({
        versionRoot: found.versionRoot,
        mailboxRelPath: mailboxDirectory(env.mailboxUrl),
        storeUuid,
        rowId: env.rowId,
      }),
    isBodyComplete: (env, bodyRef) =>
      bodyRef?.startsWith(bodyFolderOf(env.mailboxUrl)) === true &&
      !bodyRef.endsWith(".partial.emlx"),
  };
}

/** Whether a message was stored without its whole text, or from a file Apple Mail has moved since. */
export function hasMissingBodies(
  stored: ReadonlyArray<StoredMailRow>,
  index: MailIndexContents,
): boolean {
  const bodyRefs = new Map(stored.map((row) => [row.external_id, row.body_ref]));
  return index.envelopes.some(
    (env) => !index.isBodyComplete(env, bodyRefs.get(String(env.rowId)) ?? null),
  );
}

function readIndexWrittenAt(indexPath: string): number {
  const times = [indexPath, `${indexPath}-wal`].map(
    (path) => NodeFS.statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0,
  );
  return Math.max(...times);
}
