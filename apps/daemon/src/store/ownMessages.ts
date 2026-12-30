// @effect-diagnostics globalDate:off
import type { OutgoingFile } from "../outbox/outgoingFiles.ts";
import { readSendsAt } from "../outbox/sendGrace.ts";
import type { AgentText } from "./agentDraftRow.ts";
import {
  createAgentMessageDraft,
  type DraftMessageOutcome,
  type MessageRequest,
} from "./AgentMessageDraft.ts";
import {
  createAgentReactionDraft,
  type DraftReactionOutcome,
  type ReactionRequest,
} from "./AgentReactionDraft.ts";
import { createAgentReplyDraft } from "./AgentReplyDraft.ts";
import type { DraftReplyOutcome } from "./agentReplyRequest.ts";
import {
  sendAgentMessage,
  sendAgentReaction,
  sendAgentReply,
  type SendMessageOutcome,
  type SendReactionOutcome,
  type SendReplyOutcome,
} from "./AgentReplySend.ts";
import { withdrawApprovedDraft } from "./draftApprovals.ts";
import { setInboxItemState } from "./InboxMutations.ts";
import { sqlGet } from "./queryRows.ts";
import { filterAccounts } from "./ScopedItem.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Whose message is meant. Another connection's is never found. */
interface OwnMessageRequest {
  readonly connectionId: string;
  readonly accountIds: ReadonlyArray<string>;
  readonly id: string;
}

/** What became of a message that a connection wrote. */
type OwnMessageState = "waiting" | "goingOut" | "sending" | "sent" | "held" | "discarded";

export interface OwnMessage {
  readonly id: string;
  readonly subject: string;
  readonly state: OwnMessageState;
  /** Whether it goes out without the person having looked at it. */
  readonly isSentByAgent: boolean;
  /** Until when it can be stopped, while it is going out. */
  readonly goesOutAtMs?: number | undefined;
  readonly sentAtMs?: number | undefined;
}

interface WithdrawOutcome {
  readonly message: OwnMessage;
  readonly isWithdrawn: boolean;
}

/** A message that was written, and where it goes: to a chat, or else as a mail. */
interface FinishedMessage {
  readonly text: string;
  readonly accountId: string;
  readonly channelId?: string | undefined;
}

/** Finds files that a connection handed over, and refuses when it did not. */
export type FindFiles = (ids: ReadonlyArray<string>) => ReadonlyArray<OutgoingFile>;

/** A message that answers nothing, as a connection gives it. */
type NewMessage = Pick<MessageRequest, keyof AgentText | "to" | "subject" | "accountId">;

/** A reaction to one message, as a connection gives it. */
type NewReaction = Pick<ReactionRequest, "itemId" | "emoji" | "isOn">;

/** What a connection can do with messages of its own. */
export interface ScopedMessages {
  readonly findFiles: FindFiles;
  /** Leaves a reply waiting for the person, in an account the connection may write drafts in. */
  draftReply(itemId: string, message: AgentText): DraftReplyOutcome;
  /** Leaves a message of its own waiting for the person, at every level that may write drafts. */
  draftMessage(message: NewMessage): DraftMessageOutcome;
  /** Sends a reply without asking, in an account the connection may send from. */
  sendReply(itemId: string, message: AgentText): SendReplyOutcome;
  /** Sends a message of its own without asking, to anyone, in such an account. */
  sendMessage(message: NewMessage): SendMessageOutcome;
  /** Leaves a reaction, or taking one back, waiting for the person. */
  draftReaction(reaction: NewReaction): DraftReactionOutcome;
  /** Reacts, or takes a reaction back, without asking. */
  sendReaction(reaction: NewReaction): SendReactionOutcome;
  /** The words that go out. A mail gets the signature that Apple Mail has for the account. */
  finishText(message: FinishedMessage): string;
  /** A message this connection wrote, and what became of it. */
  read(id: string): OwnMessage | undefined;
  withdraw(id: string): WithdrawOutcome | undefined;
}

interface OwnMessageRow {
  readonly id: string;
  readonly subject: string;
  readonly place: string | null;
  readonly draftState: string;
  readonly outboxId: string | null;
  readonly outboxState: string | null;
  readonly updatedAt: number | null;
  readonly sentByAgent: number | null;
}

const OUTBOX_STATES: Readonly<Record<string, OwnMessageState>> = {
  pending_undo: "goingOut",
  dispatching: "sending",
  uncertain: "sending",
  confirmed: "sent",
  failed: "held",
  staged_no_send: "held",
  /** Only one that may have been sent before it was discarded is looked at. */
  cancelled: "sending",
};

function readState({ outboxState, draftState, place }: OwnMessageRow): OwnMessageState {
  const inOutbox = OUTBOX_STATES[outboxState ?? ""];
  if (inOutbox !== undefined) return inOutbox;
  const isWaiting = draftState === "pending_review" && place !== null && place !== "deleted";
  return isWaiting ? "waiting" : "discarded";
}

/** Finds a message that this connection wrote, in the accounts it still reads. */
function readOwnMessage(
  store: StoreDb,
  { connectionId, accountIds, id }: OwnMessageRequest,
): OwnMessage | undefined {
  const accounts = filterAccounts(accountIds);
  const row = sqlGet<OwnMessageRow>(
    store.db,
    `SELECT d.inbox_id AS id, d.subject, d.state AS draftState, n.state AS place,
            o.id AS outboxId, o.state AS outboxState, o.updated_at AS updatedAt,
            o.payload_json ->> '$.sentByAgent' AS sentByAgent
     FROM drafts d LEFT JOIN inbox_items n ON n.id = d.inbox_id
     LEFT JOIN outbox o ON o.payload_json ->> '$.inboxId' = d.inbox_id 
       AND (o.state != 'cancelled' OR o.payload_json ->> '$.heldAs' = 'uncertain')
     WHERE d.inbox_id = ? AND d.agent_id = ? AND d.${accounts.sql}
     ORDER BY o.created_at DESC LIMIT 1`,
    id,
    connectionId,
    ...accounts.ids,
  );
  if (row === undefined) return undefined;
  const state = readState(row);
  return {
    id: row.id,
    subject: row.subject,
    state,
    isSentByAgent: row.sentByAgent === 1,
    goesOutAtMs:
      state === "goingOut" && row.outboxId !== null ? readSendsAt(store, row.outboxId) : undefined,
    sentAtMs: state === "sent" ? (row.updatedAt ?? undefined) : undefined,
  };
}

/**
 * Takes back a message this connection wrote, while it waits for the person or before it goes out
 * by itself. What the person approved is theirs to stop. Returns what it was, or nothing when it is
 * not a message of this connection.
 */
function withdrawOwnMessage(
  store: StoreDb,
  request: OwnMessageRequest,
): WithdrawOutcome | undefined {
  return store.transaction(() => {
    const message = readOwnMessage(store, request);
    if (message === undefined) return undefined;
    const isMinuteOver = (message.goesOutAtMs ?? Number.POSITIVE_INFINITY) <= Date.now();
    const isStoppable = message.state === "goingOut" && message.isSentByAgent && !isMinuteOver;
    if (message.state !== "waiting" && !isStoppable) return { message, isWithdrawn: false };
    if (isStoppable) withdrawApprovedDraft(store, message.id);
    setInboxItemState(store, { id: message.id, state: "deleted" });
    return { message, isWithdrawn: true };
  });
}

type MessageGrant = Omit<Parameters<typeof sendAgentReply>[1], "itemId" | keyof AgentText> & {
  readonly findFiles: FindFiles;
  readonly readSignature: (accountId: string) => string | undefined;
};

/** Opens the messages of one connection, in the accounts it still reads. */
export function openScopedMessages(store: StoreDb, grant: MessageGrant): ScopedMessages {
  const { connectionId, accountIds, rights } = grant;
  const drafting = { connectionId, accountIds, allowedIds: rights.draft };
  return {
    findFiles: grant.findFiles,
    draftReply: (itemId, message) =>
      createAgentReplyDraft(store, { ...message, ...drafting, itemId }),
    draftMessage: (message) => createAgentMessageDraft(store, { ...message, ...drafting }),
    sendReply: (itemId, message) => sendAgentReply(store, { ...grant, ...message, itemId }),
    sendMessage: (message) => sendAgentMessage(store, { ...grant, ...message }),
    draftReaction: (reaction) => createAgentReactionDraft(store, { ...reaction, ...drafting }),
    sendReaction: (reaction) => sendAgentReaction(store, { ...grant, ...reaction }),
    finishText: ({ accountId, channelId, text }) => {
      if (channelId !== undefined) return text;
      const signature = grant.readSignature(accountId) ?? "";
      return signature === "" ? text : `${text}\n\n${signature}`;
    },
    read: (id) => readOwnMessage(store, { ...grant, id }),
    withdraw: (id) => withdrawOwnMessage(store, { ...grant, id }),
  };
}
