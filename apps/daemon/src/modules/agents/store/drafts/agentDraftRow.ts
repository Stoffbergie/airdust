// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { ChatSourceId, WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { insertDraftInboxRow } from "../../../inbox/store/draftInboxRow.ts";
import type { OutgoingFile } from "../../../outbox/outgoingFiles.ts";

/** What a connection wrote. */
export interface AgentText {
  readonly text: string;
  /** The same with its formatting, when it has any. */
  readonly written?: WrittenText | undefined;
  /** What goes with it. */
  readonly files?: ReadonlyArray<OutgoingFile> | undefined;
  /** Whether it is kept from the person until the connection gives it again, or for a while. */
  readonly isHeld?: boolean | undefined;
}

interface AgentDraft extends AgentText {
  readonly connectionId: string;
  /** Which of the chats that share the connection writes, when it says so. */
  readonly session?: string | undefined;
  readonly accountId: string;
  readonly accountAddress: string;
  readonly subject: string;
  /** What the inbox shows of it, when that is not how its text starts. */
  readonly preview?: string | undefined;
  /** Who it is for, the way the list names a draft. */
  readonly receiver: string;
  readonly toJson: string;
  /** The message it answers, shown above the draft. Nothing for a new message. */
  readonly answeredJson?: string | undefined;
  /** What it needs to go out as a reply to that message. */
  readonly replyJson?: string | undefined;
  /** The event it adds to a calendar. */
  readonly eventJson?: string | undefined;
  /** The conversation it is written in. Left out for a mail. */
  readonly chat?:
    | { readonly id: string; readonly name: string; readonly source: ChatSourceId }
    | undefined;
}

function readKind({ chat, eventJson }: AgentDraft): "mail" | "chat" | "event" {
  if (eventJson !== undefined) return "event";
  return chat === undefined ? "mail" : "chat";
}

function requireConnection(store: StoreDb, id: string) {
  const connection = sqlGet<{ readonly name: string; readonly client: string }>(
    store.db,
    `SELECT name, client FROM connections WHERE id = ?`,
    id,
  );
  if (connection === undefined) throw new KnownFailure("This connection no longer exists");
  return connection;
}

/** Has a message of a connection wait in the inbox for the person, and returns its id there. */
export function insertAgentDraft(store: StoreDb, draft: AgentDraft): string {
  const { chat, accountId, accountAddress, subject, text } = draft;
  const short = NodeCrypto.randomUUID().slice(-12);
  const inboxId = `draft-agent-${short}`;
  const draftId = `dr-${short}`;
  const draftRef = `airdust:draft/${short}`;
  const now = Date.now();
  const connection = requireConnection(store, draft.connectionId);
  store.transaction(() => {
    store.db
      .prepare(
        `INSERT INTO drafts(
           id, inbox_id, draft_ref, kind, account_id, account_address, agent_id, agent_name,
           agent_client, created_time, subject, channel_id, channel_name, to_json,
           parent_context_json, closing_text, closing_written_json, attachments_json,
           reply_json, event_json, is_text_changed_here, heard, agent_session, state, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Just now', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, 'pending_review', ?)`,
      )
      .run(
        draftId,
        inboxId,
        draftRef,
        readKind(draft),
        accountId,
        accountAddress,
        draft.connectionId,
        connection.name,
        connection.client,
        subject,
        chat?.id ?? null,
        chat?.name ?? null,
        draft.toJson,
        draft.answeredJson ?? null,
        text,
        draft.written === undefined ? null : JSON.stringify(draft.written),
        JSON.stringify(draft.files ?? []),
        draft.replyJson ?? null,
        draft.eventJson ?? null,
        draft.session ?? null,
        now,
      );
    insertDraftInboxRow(store, {
      inboxId,
      accountId,
      accountAddress,
      draftId,
      draftRef,
      chat,
      isHeld: draft.isHeld,
      isEvent: draft.eventJson !== undefined,
      agentClient: connection.client,
      recipientName: draft.receiver,
      subject,
      body: draft.preview ?? text,
      now,
    });
  });
  store.bumpRevision();
  return inboxId;
}
