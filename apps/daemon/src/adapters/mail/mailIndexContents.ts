// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  BACKGROUND_LOCK_WAIT_MS,
  type MailEnvelopeRecord,
  readMailEnvelopes,
  readMailStoreUuid,
  readNewestRowId,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import { discoverMailFolders } from "./mailFolders.ts";
import type { StoredMailIdentity } from "./mailIdentity.ts";
import { discoverAppleMailAccounts, type ResolvedAppleMailAccount } from "./mailMetadata.ts";
import { mailboxDirectory, resolveEmlxPath } from "./mailPaths.ts";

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

/** Reads accounts and messages from Apple Mail's index in one go, then lets go of the file. */
export function readMailIndex(
  found: {
    readonly versionRoot: string;
    readonly indexPath: string;
    readonly mailRoot: string | undefined;
  },
  storedRows: ReadonlyArray<StoredMailIdentity>,
  awaited: ReadonlyArray<StoredMailIdentity>,
): MailIndexContents {
  const writtenAt = readIndexWrittenAt(found.indexPath);
  const contents = withEnvelopeIndex(
    found.indexPath,
    (db) => ({
      accounts: discoverAppleMailAccounts(db),
      envelopes: readMailEnvelopes(db, storedRows, awaited),
      newestRowId: readNewestRowId(db),
      storeUuid: readMailStoreUuid(db),
    }),
    BACKGROUND_LOCK_WAIT_MS,
  );
  const { accounts, envelopes, newestRowId, storeUuid } = contents;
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
    isBodyComplete: (env, bodyRef) => {
      const mailbox = NodePath.join(
        found.versionRoot,
        mailboxDirectory(env.mailboxUrl),
        storeUuid,
        NodePath.sep,
      );
      return bodyRef?.startsWith(mailbox) === true && !bodyRef.endsWith(".partial.emlx");
    },
  };
}

function readIndexWrittenAt(indexPath: string): number {
  const times = [indexPath, `${indexPath}-wal`].map(
    (path) => NodeFS.statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0,
  );
  return Math.max(...times);
}

/** Changes whenever Apple Mail has written to its index. */
export function readIndexFileStamp(indexPath: string): string {
  const part = (path: string): string => {
    const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
    return stat === undefined ? "none" : `${String(stat.mtimeMs)}:${String(stat.size)}`;
  };
  return `${part(indexPath)}|${part(`${indexPath}-wal`)}`;
}
