// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeUtil from "node:util";

import type { ChatSourceId, WrittenText } from "@airdust/contracts";
import { readPlainText, toPlainText } from "@airdust/shared/writing/writtenText";

import { parseJsonSafe, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { validateChatFiles } from "../../../chat/store/messages/chatSendChecks.ts";
import { describeOwnWhen } from "../../../outbox/calendar/mailMeetingText.ts";
import { readDraftReaction } from "../../../outbox/chat/agentReaction.ts";
import { type OutgoingFile, parseOutgoingFiles } from "../../../outbox/outgoingFiles.ts";
import { readWritten } from "../../../outbox/writtenContent.ts";
import { writeMarkdown } from "../../../writing/writeMarkdown.ts";
import { isTooLong } from "./AgentChatDraft.ts";
import type { AgentText } from "./agentDraftRow.ts";
import { isNew } from "./AgentEventChange.ts";
import { nameMentions, refuseMentions, writeMentions } from "./agentMentions.ts";
import { type DraftEvent, parseDraftEvent } from "./draftEvent.ts";
import { IS_FEEDBACK_HEARD_SQL } from "./draftHearing.ts";

/** A draft of a connection that waits, as it is now. */
export interface WaitingDraft {
  readonly id: string;
  readonly accountId: string;
  readonly kind: "mail" | "chat" | "event";
  readonly subject: string;
  readonly text: string;
  readonly written?: WrittenText | undefined;
  readonly channelId?: string | undefined;
  readonly source?: ChatSourceId | undefined;
  readonly isReply: boolean;
  readonly isReaction: boolean;
  /** Whether the person left the signature out. */
  readonly isUnsigned: boolean;
  /** Whether its chat is hidden, so that the person does not see the draft. */
  readonly isHidden: boolean;
  /** Whether the person changed the text since the connection last wrote it. */
  readonly isTextChangedHere: boolean;
  readonly files: ReadonlyArray<OutgoingFile>;
  readonly event?: DraftEvent | undefined;
}

/** What a connection changes in its draft. What is left out stays. */
export interface DraftEdit {
  readonly message?: Pick<AgentText, "text" | "written"> | undefined;
  /** Which text of the person it was written after. */
  readonly version?: string | undefined;
  readonly files?: ReadonlyArray<OutgoingFile> | undefined;
  readonly subject?: string | undefined;
  readonly event?: Pick<DraftEvent, "startAt" | "endAt" | "isAllDay" | "locationName"> | undefined;
}

export type DraftEditOutcome =
  | { readonly ok: true; readonly draft: WaitingDraft; readonly isChanged: boolean }
  | {
      readonly ok: false;
      readonly problem: "notAllowedHere" | "tooLong" | "nothingLeft" | "nothingNew";
    }
  | ({ readonly ok: false; readonly problem: "changedByPerson" } & PersonText);

/** What the person made of the text, so that the connection can go on from there. */
export interface PersonText {
  /** With the marks that a connection writes. */
  readonly text: string;
  /** Whether the marks say everything about how it looks. */
  readonly isExact: boolean;
  /** Names this text. The connection gives it back to show that it read this one. */
  readonly version: string;
}

/** Reads a draft that waits. Whose it is has to be known before. */
export function readWaitingDraft(store: StoreDb, id: string): WaitingDraft | undefined {
  const row = sqlGet<{
    readonly account_id: string;
    readonly kind: WaitingDraft["kind"];
    readonly subject: string;
    readonly closing_text: string;
    readonly closing_written_json: string | null;
    readonly with_signature: number | null;
    readonly is_hidden: number;
    readonly channel_id: string | null;
    readonly source: ChatSourceId | null;
    readonly reply_json: string | null;
    readonly event_json: string | null;
    readonly attachments_json: string;
    readonly is_text_changed_here: number;
  }>(
    store.db,
    `SELECT d.account_id, d.kind, d.subject, d.closing_text, d.closing_written_json, d.with_signature,
            d.channel_id, d.reply_json,
            d.event_json, d.attachments_json, d.is_text_changed_here,
            (SELECT c.source FROM containers c WHERE c.id = d.channel_id) AS source,
            EXISTS (SELECT 1 FROM containers c
              WHERE c.id = d.channel_id AND c.is_included = 0) AS is_hidden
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
    written: readWritten(parseJsonSafe(row.closing_written_json, undefined)),
    channelId: row.channel_id ?? undefined,
    source: row.source ?? undefined,
    isReply: row.reply_json !== null,
    isReaction: readDraftReaction(row.reply_json) !== undefined,
    isUnsigned: row.with_signature === 0,
    isHidden: row.is_hidden === 1,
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

/** Gives the text of a draft the way its connection can write it again. */
export function describePersonText({ kind, text, written, source }: WaitingDraft): PersonText {
  const version = NodeCrypto.createHash("sha256")
    .update(JSON.stringify([text, written ?? null]))
    .digest("hex")
    .slice(0, 12);
  const lines = written ?? readPlainText(text);
  if (kind === "event") {
    return { text: toPlainText(lines, { withAddresses: true }), isExact: true, version };
  }
  const canName = kind === "chat" && source !== "whatsapp";
  return { ...writeMarkdown(canName ? writeMentions(lines) : lines), version };
}

/** Completes what changes with what the draft has now. */
function applyEdit(draft: WaitingDraft, { message, files, subject, event }: DraftEdit) {
  return {
    ...draft,
    subject: subject ?? draft.subject,
    text: message?.text ?? draft.text,
    written: message === undefined ? draft.written : message.written,
    files: files ?? draft.files,
    event: draft.event && { ...draft.event, ...event },
    isTextChangedHere: message === undefined && draft.isTextChangedHere,
  };
}

function saveDraft(store: StoreDb, next: WaitingDraft): void {
  const { id, subject, text, written, files, event, isTextChangedHere } = next;
  const eventLine = event === undefined ? "" : `${describeOwnWhen(event)}\n`;
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE drafts
         SET subject = ?, closing_text = ?, closing_written_json = ?, attachments_json = ?,
             event_json = ?, is_text_changed_here = ?, agent_edits = agent_edits + 1,
             done_feedback = iif(${IS_FEEDBACK_HEARD_SQL}, feedback, NULL),
             feedback = iif(${IS_FEEDBACK_HEARD_SQL}, NULL, feedback), heard = '', updated_at = ?
         WHERE inbox_id = ?`,
      )
      .run(
        subject,
        text,
        written === undefined ? null : JSON.stringify(written),
        JSON.stringify(files),
        event === undefined ? null : JSON.stringify(event),
        isTextChangedHere ? 1 : 0,
        Date.now(),
        id,
      );
    store.db
      .prepare(`UPDATE inbox_items SET title = ?, snippet = ?, rev = rev + 1 WHERE id = ?`)
      .run(subject, `${eventLine}${text}`.trim().slice(0, 140), id);
  });
  store.bumpRevision();
}

function findProblem(draft: WaitingDraft, next: WaitingDraft, { message, files }: DraftEdit) {
  if (draft.kind === "chat" && message !== undefined && isTooLong(draft.accountId, message)) {
    return "tooLong";
  }
  if (files?.length === 0 && next.text.trim() === "") return "nothingLeft";
  const { subject: title, text: notes, event } = next;
  if (event?.changes === undefined) return undefined;
  return isNew({ before: event.changes, title, notes, event }) ? undefined : "nothingNew";
}

/**
 * Changes a draft that still waits, which the person then approves as it is by that time. New words
 * never replace what the person wrote unseen: they are refused with the text there is, until the
 * connection names that text.
 */
export function editWaitingDraft(
  store: StoreDb,
  draft: WaitingDraft,
  {
    edit: given,
    allowedIds,
  }: { readonly edit: DraftEdit; readonly allowedIds: ReadonlyArray<string> },
): DraftEditOutcome {
  if (!allowedIds.includes(draft.accountId) || draft.isHidden) {
    return { ok: false, problem: "notAllowedHere" };
  }
  if (given.message !== undefined && draft.isTextChangedHere) {
    const now = describePersonText(draft);
    if (given.version !== now.version) return { ok: false, problem: "changedByPerson", ...now };
  }
  const message = given.message && finishMessage(store, draft, given.message);
  const edit = { ...given, message };
  if (draft.kind === "chat") validateChatFiles(edit.files ?? []);
  const next = applyEdit(draft, edit);
  const problem = findProblem(draft, next, edit);
  if (problem !== undefined) return { ok: false, problem };
  const isChanged = !NodeUtil.isDeepStrictEqual(next, draft);
  if (isChanged) saveDraft(store, next);
  return { ok: true, draft: next, isChanged };
}
