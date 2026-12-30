// @effect-diagnostics globalDate:off
import type { ChatSourceId } from "@airdust/contracts";

import { readDraftReaction } from "../outbox/agentReaction.ts";
import { describeOwnWhen } from "../outbox/mailMeetingText.ts";
import { type OutgoingFile, parseOutgoingFiles } from "../outbox/outgoingFiles.ts";
import { isTooLong } from "./AgentChatDraft.ts";
import type { AgentText } from "./agentDraftRow.ts";
import { nameMentions, refuseMentions } from "./agentMentions.ts";
import { validateChatFiles } from "./chatSendChecks.ts";
import { type DraftEvent, parseDraftEvent } from "./draftEvent.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** A draft of a connection that waits, as it is now. */
export interface WaitingDraft {
  readonly id: string;
  readonly accountId: string;
  readonly kind: "mail" | "chat" | "event";
  readonly subject: string;
  readonly text: string;
  readonly channelId?: string | undefined;
  readonly source?: ChatSourceId | undefined;
  readonly isReply: boolean;
  readonly isReaction: boolean;
  /** Whether the person changed the text and the connection was not told. */
  readonly isTextChangedHere: boolean;
  readonly files: ReadonlyArray<OutgoingFile>;
  readonly event?: DraftEvent | undefined;
}

/** What a connection changes in its draft. What is left out stays. */
export interface DraftEdit {
  readonly message?: Pick<AgentText, "text" | "written"> | undefined;
  readonly files?: ReadonlyArray<OutgoingFile> | undefined;
  readonly subject?: string | undefined;
  readonly event?: Pick<DraftEvent, "startAt" | "endAt" | "isAllDay" | "locationName"> | undefined;
}

export type DraftEditOutcome =
  | { readonly ok: true; readonly draft: WaitingDraft }
  | { readonly ok: false; readonly problem: "notAllowedHere" | "tooLong" }
  /** The person changed the text. It is given, so that the connection can go on from there. */
  | { readonly ok: false; readonly problem: "changedByPerson"; readonly text: string };

/** Reads a draft that waits. Whose it is has to be known before. */
export function readWaitingDraft(store: StoreDb, id: string): WaitingDraft | undefined {
  const row = sqlGet<{
    readonly account_id: string;
    readonly kind: WaitingDraft["kind"];
    readonly subject: string;
    readonly closing_text: string;
    readonly channel_id: string | null;
    readonly source: ChatSourceId | null;
    readonly reply_json: string | null;
    readonly event_json: string | null;
    readonly attachments_json: string;
    readonly is_text_changed_here: number;
  }>(
    store.db,
    `SELECT d.account_id, d.kind, d.subject, d.closing_text, d.channel_id, d.reply_json,
            d.event_json, d.attachments_json, d.is_text_changed_here,
            (SELECT c.source FROM containers c WHERE c.id = d.channel_id) AS source
     FROM drafts d WHERE d.inbox_id = ? AND d.state = 'pending_review'`,
    id,
  );
  if (row === undefined) return undefined;
  return {
    id,
    accountId: row.account_id,
    kind: row.kind,
    subject: row.subject,
    text: row.closing_text,
    channelId: row.channel_id ?? undefined,
    source: row.source ?? undefined,
    isReply: row.reply_json !== null,
    isReaction: readDraftReaction(row.reply_json) !== undefined,
    isTextChangedHere: row.is_text_changed_here === 1,
    files: parseOutgoingFiles(parseJsonSafe(row.attachments_json, [])),
    event: parseDraftEvent(row.event_json),
  };
}

/** Finishes new words the way a new draft does, with the names of the people they name. */
function finishMessage(store: StoreDb, draft: WaitingDraft, message: AgentText): AgentText {
  if (draft.kind === "chat") return nameMentions(store, draft.channelId ?? "", message);
  if (draft.kind === "mail") refuseMentions(message);
  return message;
}

function saveEdit(
  store: StoreDb,
  draft: WaitingDraft,
  { message, files, subject, event }: DraftEdit,
): WaitingDraft {
  const eventNow = draft.event && { ...draft.event, ...event };
  const next: WaitingDraft = {
    ...draft,
    subject: subject ?? draft.subject,
    text: message?.text ?? draft.text,
    files: files ?? draft.files,
    event: eventNow,
  };
  const written = message?.written === undefined ? null : JSON.stringify(message.written);
  store.db
    .prepare(
      `UPDATE drafts
       SET subject = ?, closing_text = ?, closing_written_json = IIF(?, ?, closing_written_json),
           attachments_json = IIF(?, ?, attachments_json), event_json = ?,
           agent_edits = agent_edits + 1, updated_at = ?
       WHERE inbox_id = ?`,
    )
    .run(
      next.subject,
      next.text,
      message === undefined ? 0 : 1,
      written,
      files === undefined ? 0 : 1,
      JSON.stringify(next.files),
      eventNow === undefined ? null : JSON.stringify(eventNow),
      Date.now(),
      draft.id,
    );
  const preview =
    eventNow === undefined ? next.text : `${describeOwnWhen(eventNow)}\n${next.text}`.trim();
  store.db
    .prepare(`UPDATE inbox_items SET title = ?, snippet = ?, rev = rev + 1 WHERE id = ?`)
    .run(next.subject, preview.trim().slice(0, 140), draft.id);
  store.bumpRevision();
  return next;
}

/**
 * Changes a draft that still waits, which the person then approves as it is by that time. New words
 * never replace what the person wrote unseen: the first try gives their text instead.
 */
export function editWaitingDraft(
  store: StoreDb,
  draft: WaitingDraft,
  { edit, allowedIds }: { readonly edit: DraftEdit; readonly allowedIds: ReadonlyArray<string> },
): DraftEditOutcome {
  if (!allowedIds.includes(draft.accountId)) return { ok: false, problem: "notAllowedHere" };
  const message = edit.message && finishMessage(store, draft, edit.message);
  if (draft.kind === "chat") {
    if (message !== undefined && isTooLong(draft.accountId, message)) {
      return { ok: false, problem: "tooLong" };
    }
    validateChatFiles(draft.source ?? "", edit.files ?? []);
  }
  if (message !== undefined && draft.isTextChangedHere) {
    store.db.prepare(`UPDATE drafts SET is_text_changed_here = 0 WHERE inbox_id = ?`).run(draft.id);
    return { ok: false, problem: "changedByPerson", text: draft.text };
  }
  return { ok: true, draft: saveEdit(store, draft, { ...edit, message }) };
}
