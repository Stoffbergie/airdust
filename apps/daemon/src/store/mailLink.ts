import type { DatabaseSync } from "node:sqlite";

import { isNumberedMessageId, messageIdForms } from "../adapters/mail/mailIdentity.ts";
import { bareMessageId } from "../adapters/mail/storedMailFiles.ts";
import { sqlAll } from "./queryRows.ts";

const CHUNK_SIZE = 200;

/** One message being checked for whether its Message-ID is shared by distinct messages. */
export interface MailLinkCandidate {
  readonly accountId: string;
  readonly messageId: string;
  readonly senderEmail: string;
  readonly createdAt: number;
}

interface StoredKeyRow {
  readonly global_key: string;
  readonly sender_email: string;
  readonly created_at: number;
}

function messageSignature(senderEmail: string, createdAt: number): string {
  return JSON.stringify([senderEmail.toLowerCase(), createdAt]);
}

function recordIdentity(
  byBareId: Map<string, Set<string>>,
  messageId: string,
  signature: string,
): void {
  const bare = bareMessageId(messageId);
  let seen = byBareId.get(bare);
  if (seen === undefined) {
    seen = new Set();
    byBareId.set(bare, seen);
  }
  seen.add(signature);
}

/**
 * Returns bare Message-IDs shared by more than one distinct message across the candidates and mail
 * store, so callers omit ambiguous macOS `message://` links.
 */
export function findSharedMessageIds(
  db: DatabaseSync,
  candidates: ReadonlyArray<MailLinkCandidate>,
): ReadonlySet<string> {
  const byBareId = new Map<string, Set<string>>();
  for (const { messageId, senderEmail, createdAt } of candidates) {
    if (isNumberedMessageId(messageId)) continue;
    recordIdentity(byBareId, messageId, messageSignature(senderEmail, createdAt));
  }
  const bareIds = [...byBareId.keys()];
  for (let start = 0; start < bareIds.length; start += CHUNK_SIZE) {
    const forms = bareIds.slice(start, start + CHUNK_SIZE).flatMap(messageIdForms);
    const placeholders = forms.map(() => "?").join(", ");
    const rows = sqlAll<StoredKeyRow>(
      db,
      `SELECT global_key, sender_email, created_at
       FROM items WHERE source = 'mail' AND global_key IN (${placeholders})`,
      ...forms,
    );
    for (const row of rows) {
      recordIdentity(byBareId, row.global_key, messageSignature(row.sender_email, row.created_at));
    }
  }
  const shared = new Set<string>();
  for (const [bare, identities] of byBareId) {
    if (identities.size > 1) shared.add(bare);
  }
  return shared;
}

/** The link macOS opens a mail by. Omitted when absent or shared across distinct messages. */
export function linkToMail(messageId: string, sharedIds?: ReadonlySet<string>): string | undefined {
  if (isNumberedMessageId(messageId)) return undefined;
  const bare = bareMessageId(messageId);
  if (sharedIds?.has(bare) === true) return undefined;
  return `message://${encodeURIComponent(`<${bare}>`)}`;
}

/** Resolves a live mail envelope's link, checking the store when a shared set was not passed. */
export function resolveLiveMailLink(
  db: DatabaseSync,
  env: {
    readonly accountId: string;
    readonly rfcMessageId: string;
    readonly senderEmail: string;
    readonly dateReceivedMs: number;
  },
  sharedIds?: ReadonlySet<string>,
): string | undefined {
  const shared =
    sharedIds ??
    findSharedMessageIds(db, [
      {
        accountId: env.accountId,
        messageId: env.rfcMessageId,
        senderEmail: env.senderEmail,
        createdAt: env.dateReceivedMs,
      },
    ]);
  return linkToMail(env.rfcMessageId, shared);
}
