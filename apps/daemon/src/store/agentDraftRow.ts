// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { ChatSourceId, WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import type { OutgoingFile } from "../outbox/outgoingFiles.ts";
import { insertDraftInboxRow } from "./draftInboxRow.ts";
import { sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** What a connection wrote. */
export interface AgentText {
  readonly text: string;
  /** The same with its formatting, when it has any. */
  readonly written?: WrittenText | undefined;
  /** What goes with it. */
  readonly files?: ReadonlyArray<OutgoingFile> | undefined;
}

interface AgentDraft extends AgentText {
  readonly connectionId: string;
  readonly accountId: string;
  readonly accountAddress: string;
  readonly subject: string;
  /** Who it is for, the way the list names a draft. */
  readonly receiver: string;
  readonly toJson: string;
  /** The message it answers, shown above the draft. Nothing for a new message. */
  readonly answeredJson?: string | undefined;
  /** What it needs to go out as a reply to that message. */
  readonly replyJson?: string | undefined;
  /** The conversation it is written in. Left out for a mail. */
  readonly chat?:
    | { readonly id: string; readonly name: string; readonly source: ChatSourceId }
    | undefined;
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
           reply_json, state, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Just now', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?)`,
      )
      .run(
        draftId,
        inboxId,
        draftRef,
        chat === undefined ? "mail" : "chat",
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
        now,
      );
    insertDraftInboxRow(store, {
      inboxId,
      accountId,
      accountAddress,
      draftId,
      draftRef,
      chat,
      agentClient: connection.client,
      recipientName: draft.receiver,
      subject,
      body: text,
      now,
    });
  });
  store.bumpRevision();
  return inboxId;
}
