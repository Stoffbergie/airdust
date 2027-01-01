// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { discoverMailFolders } from "../folders/mailFolders.ts";
import {
  discoverAppleMailAccounts,
  type ResolvedAppleMailAccount,
} from "../reading/mailMetadata.ts";
import { BACKGROUND_LOCK_WAIT_MS, readMailStoreUuid } from "../sync/envelopeReader.ts";
import { mailboxDirectory, resolveEmlxPath } from "../sync/mailPaths.ts";
import { type KnownMail, type MailBefore, readMail } from "../sync/mailSinceLastRead.ts";
import type { StoredMailRow } from "../sync/mailSyncPlan.ts";
import { readEnvelopeIndexInSteps } from "../sync/sharedEnvelopeIndex.ts";

/** What one pass over Apple Mail's index found, and how to reach the message files. */
export interface MailIndexContents extends KnownMail {
  readonly accounts: ReadonlyMap<string, ResolvedAppleMailAccount>;
  /** Whether all mail was read, and not only what was new since the last time. */
  readonly isWhole: boolean;
  /** When Apple Mail had last written to its index before it was read. */
  readonly writtenAt: number;
  /** What the folder list shows, to notice a change to it. */
  readonly folders: string;
  readonly inboxes: string;
  readonly locateBody: (env: MailEnvelopeRecord) => string | undefined;
  /** Whether a stored file is the whole message, in the mailbox the message is in now. */
  readonly isBodyComplete: (env: MailEnvelopeRecord, bodyRef: string | null) => boolean;
}

/** Changes with the mailboxes there are and how much is in them. */
export function describeFolders(mailRoot: string | undefined): string {
  return JSON.stringify(discoverMailFolders(mailRoot));
}

/** Changes with the mailboxes there are and how much is in the inboxes. */
export function describeInboxes(mailRoot: string | undefined): string {
  return JSON.stringify(
    discoverMailFolders(mailRoot).map((folder) => (folder.role === "inbox" ? folder : folder.id)),
  );
}

function countInboxMessages(mailRoot: string | undefined): number {
  const inboxes = discoverMailFolders(mailRoot).filter(({ role }) => role === "inbox");
  return inboxes.reduce((sum, { totalCount }) => sum + totalCount, 0);
}

/**
 * Reads accounts and messages from Apple Mail's index in steps, then lets go of the file. Looks at
 * the folders first, so that what is moved meanwhile still shows as a change the next time.
 */
export function* readMailIndex(
  found: {
    readonly versionRoot: string;
    readonly indexPath: string;
    readonly mailRoot: string | undefined;
  },
  before: MailBefore,
): Generator<void, MailIndexContents> {
  const writtenAt = readIndexWrittenAt(found.indexPath);
  const folders = describeFolders(found.mailRoot);
  const inboxes = describeInboxes(found.mailRoot);
  const inboxTotal = countInboxMessages(found.mailRoot);
  const contents = yield* readEnvelopeIndexInSteps(
    found.indexPath,
    function* (db) {
      const accounts = discoverAppleMailAccounts(db);
      yield;
      const { mail, isWhole } = yield* readMail(db, before, inboxTotal);
      return { accounts, mail, isWhole, storeUuid: readMailStoreUuid(db) };
    },
    BACKGROUND_LOCK_WAIT_MS,
  );
  const { accounts, mail, isWhole, storeUuid } = contents;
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
    ...mail,
    accounts,
    isWhole,
    writtenAt,
    folders,
    inboxes,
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

/** A message without its whole text, or whose file Apple Mail has moved, and the file it is from. */
export interface MissingBody {
  readonly env: MailEnvelopeRecord;
  readonly bodyRef: string | undefined;
}

export function listMissingBodies(
  stored: ReadonlyArray<StoredMailRow>,
  index: MailIndexContents,
): ReadonlyArray<MissingBody> {
  const bodyRefs = new Map(stored.map((row) => [row.external_id, row.body_ref]));
  return index.envelopes.flatMap((env) => {
    const bodyRef = bodyRefs.get(String(env.rowId)) ?? null;
    return index.isBodyComplete(env, bodyRef) ? [] : [{ env, bodyRef: bodyRef ?? undefined }];
  });
}

function readIndexWrittenAt(indexPath: string): number {
  const times = [indexPath, `${indexPath}-wal`].map(
    (path) => NodeFS.statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0,
  );
  return Math.max(...times);
}
