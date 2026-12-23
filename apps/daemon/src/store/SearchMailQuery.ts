import type { AvatarTint, SearchHitView } from "@airdust/contracts";

import type { MailEnvelopeRecord } from "../adapters/mail/envelopeReader.ts";
import {
  identityOfCurrent,
  identityOfStored,
  shownFolderMessageId,
  type StoredMailIdentity,
} from "../adapters/mail/mailIdentity.ts";
import { readInboxIdNaming } from "../adapters/mail/mailIndexGeneration.ts";
import { searchAppleMail } from "../adapters/mail/mailSearchReader.ts";
import { personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll } from "./queryRows.ts";
import type { SearchContext } from "./SearchEngine.ts";
import { formatSearchRecencyTime, scoreSearchHit } from "./searchScoring.ts";

const MAX_SHOWN_LENGTH = 500;

function toMailHit(ctx: SearchContext, env: MailEnvelopeRecord, rankIndex: number): SearchHitView {
  const id = shownFolderMessageId(env);
  const sender = env.senderName.slice(0, MAX_SHOWN_LENGTH);
  const snippet = env.summary.slice(0, MAX_SHOWN_LENGTH);
  const title = env.subject.slice(0, MAX_SHOWN_LENGTH) || snippet.slice(0, 60);
  const { initials, tint } = personMeta(env.senderEmail, sender, false);
  return {
    id,
    kind: "mail",
    source: "mail",
    accountId: env.accountId,
    title,
    subtitle: `${sender} · mail`,
    snippet,
    time: formatSearchRecencyTime(env.dateReceivedMs, ctx.nowMs),
    initials,
    tint: tint as AvatarTint,
    senderEmail: env.senderEmail || undefined,
    targetSection: "inbox",
    targetId: id,
    score: scoreSearchHit({
      rankIndex,
      createdAt: env.dateReceivedMs,
      nowMs: ctx.nowMs,
      foldedTerms: ctx.foldedTerms,
      title,
      sender,
    }),
  };
}

/** Finds out which messages belong to a conversation deleted in Airdust. */
function readDeletedCheck(ctx: SearchContext): (env: MailEnvelopeRecord) => boolean {
  const deleted = new Set<string | undefined>(
    sqlAll<{ readonly inbox_id: string }>(
      ctx.db,
      `SELECT inbox_id FROM local_triage_intent WHERE state = 'deleted'`,
    ).map((row) => row.inbox_id),
  );
  const inboxIdOf = readInboxIdNaming(ctx);
  return (env) => deleted.has(inboxIdOf(env));
}

/**
 * Searches archived, sent, filed and older mail in Apple Mail itself. While Mail's index cannot be
 * read, the mail Airdust stored is still found.
 */
export function searchUnstoredMail(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
  isSuperseded: () => boolean,
): Array<SearchHitView> {
  const stored = sqlAll<StoredMailIdentity>(
    ctx.db,
    `SELECT external_id, account_id, global_key, sender_email, created_at
     FROM items WHERE source = 'mail'`,
  );
  const known = new Set(stored.map(identityOfStored));
  try {
    const isDeleted = readDeletedCheck(ctx);
    return searchAppleMail({
      terms: ctx.terms,
      accountIds,
      ownAddresses: queryOwnMailAddresses(ctx.db),
      isLeftOut: (env) => known.has(identityOfCurrent(env)) || isDeleted(env),
      isSuperseded,
    }).map((env, rankIndex) => toMailHit(ctx, env, rankIndex));
  } catch {
    return [];
  }
}
