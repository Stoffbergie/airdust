import type { DatabaseSync } from "node:sqlite";

// @effect-diagnostics globalDate:off
import { withoutHistory } from "@airdust/shared/mail/mailHistory";
import { findShownMessage } from "@airdust/shared/mail/mailMessageId";

import { sqlGet } from "../../../store/queryRows.ts";
import {
  formatLocalIso,
  type ReadRequest,
  type ScopedItem,
} from "../../agents/scoped/ScopedItem.ts";
import { type Page, withoutPadding } from "../../agents/scoped/scopedPages.ts";
import type { MailThreadKey, ThreadEntry } from "../../mailThreads.ts";
import { writeMailPerson } from "../store/ownMail.ts";
import { listThreadEntries } from "./MailThreadMessages.ts";
import { listMailLinks } from "./scopedMailLinks.ts";

const MAIL_MESSAGE_LIMIT = 20;
const MAX_TEXT_LENGTH = 10_000;

function describeText(
  text: string,
  { subject, isWhole }: { readonly subject: string; readonly isWhole: boolean },
): { readonly text: string } & Record<string, unknown> {
  if (isWhole) return { text };
  const clean = withoutPadding(text);
  const own = withoutHistory(clean, subject);
  return {
    text: own.slice(0, MAX_TEXT_LENGTH).toWellFormed(),
    historyLeftOut: own.length < clean.length || undefined,
    textCutShort: own.length > MAX_TEXT_LENGTH || undefined,
  };
}

function describeMail(entry: ThreadEntry, isWhole: boolean): Record<string, unknown> {
  const message = entry.read(true);
  const isMissingPart =
    message.isPartial || message.attachments.some((attachment) => !attachment.isDownloaded);
  const limits = { subject: entry.subject, isWhole };
  const described = describeText(message.bodyParagraphs.join("\n\n"), limits);
  return {
    id: message.id,
    from: `${message.senderName} <${message.senderEmail}>`,
    to: message.to.map(writeMailPerson),
    cc: message.cc.map(writeMailPerson),
    at: formatLocalIso(message.createdAt),
    ...described,
    ...listMailLinks(message.bodyHtml ?? "", {
      shownText: described.text,
      maxLength: isWhole ? Infinity : MAX_TEXT_LENGTH,
      cut: (text) => (isWhole ? text : withoutHistory(withoutPadding(text), entry.subject)),
    }),
    notFullyDownloaded: isMissingPart || undefined,
    attachments: message.attachments.map((attachment) => attachment.name),
  };
}

/** Which mails to give, newest first. Without an offset, the one that was asked for is among them. */
function pickPage(
  entries: ReadonlyArray<ThreadEntry>,
  named: ThreadEntry | undefined,
  { offset, limit, beside }: Pick<ReadRequest, "offset" | "beside"> & { readonly limit: number },
): Page {
  const last = beside && findShownMessage(entries, beside.messageId);
  if (last !== undefined) {
    const newerCount = entries.length - 1 - entries.indexOf(last);
    if (beside?.isAfter !== true) return { offset: newerCount + 1, limit };
    return { offset: Math.max(0, newerCount - limit), limit: Math.min(limit, newerCount) };
  }
  if (offset !== undefined || named === undefined) {
    return { offset: offset ?? 0, limit };
  }
  const newerThanNamed = entries.length - 1 - entries.indexOf(named);
  return { offset: Math.max(0, newerThanNamed + 1 - limit), limit };
}

/** Reads the mails of a conversation in pages, or with `full` only the named one, all of it. */
export function readMailThread(
  db: DatabaseSync,
  thread: MailThreadKey & { readonly storedId: string; readonly subject: string },
  { offset: askedOffset, limit: askedLimit = MAIL_MESSAGE_LIMIT, isFull, beside }: ReadRequest,
): ScopedItem | undefined {
  const entries = listThreadEntries({ db, nowMs: Date.now() }, thread);
  const named = findShownMessage(entries, thread.storedId);
  if (entries.length === 0 || (thread.known !== undefined && !named)) return undefined;
  const inbox = sqlGet<{ readonly id: string; readonly state: string }>(
    db,
    `SELECT id, state FROM inbox_items WHERE thread_id = ? AND account_id = ? AND kind = 'mail' LIMIT 1`,
    thread.threadId,
    thread.accountId,
  );
  const item = {
    kind: "mail",
    id: inbox?.id ?? thread.storedId,
    accountId: thread.accountId,
    title: thread.subject,
    inInbox: inbox?.state === "open",
  } as const;
  if (isFull && named !== undefined) return { ...item, messages: [describeMail(named, true)] };
  const about = { offset: askedOffset, limit: askedLimit, beside };
  const { offset, limit } = pickPage(entries, named, about);
  const end = Math.max(0, entries.length - offset);
  const start = Math.max(0, end - limit);
  return {
    ...item,
    earlierMessagesLeftOut: start,
    laterMessagesLeftOut: entries.length - end || undefined,
    nextOffset: start > 0 ? offset + limit : undefined,
    messages: entries.slice(start, end).map((entry) => describeMail(entry, isFull)),
  };
}
