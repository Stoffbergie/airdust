// @effect-diagnostics globalDate:off
import type { MeetingProblem } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { readNewEventProblem } from "../../calendar/store/MeetingQueries.ts";
import { setInboxItemState } from "../../inbox/store/InboxMutations.ts";
import type { OutgoingFile } from "../../outbox/outgoingFiles.ts";
import { waitsForNetwork } from "../../outbox/sendTimes.ts";
import {
  type DraftEdit,
  type DraftEditOutcome,
  describePersonText,
  editWaitingDraft,
  type PersonText,
  readWaitingDraft,
  type WaitingDraft,
} from "../store/drafts/AgentDraftEdit.ts";
import type { AgentText } from "../store/drafts/agentDraftRow.ts";
import {
  createAgentEventChange,
  type EventChange,
  type EventChangeOutcome,
} from "../store/drafts/AgentEventChange.ts";
import {
  createAgentEventDraft,
  type DraftEventOutcome,
  type NewEvent,
} from "../store/drafts/AgentEventDraft.ts";
import {
  createAgentMessageDraft,
  type DraftMessageOutcome,
  type MessageRequest,
} from "../store/drafts/AgentMessageDraft.ts";
import {
  createAgentReactionDraft,
  type DraftReactionOutcome,
  type ReactionRequest,
} from "../store/drafts/AgentReactionDraft.ts";
import { createAgentReplyDraft } from "../store/drafts/AgentReplyDraft.ts";
import type { DraftReplyOutcome, ReplyRequest } from "../store/drafts/agentReplyRequest.ts";
import {
  sendAgentEvent,
  sendAgentMessage,
  sendAgentReaction,
  sendAgentReply,
  type SendEventOutcome,
  type SendMessageOutcome,
  type SendReactionOutcome,
  type SendReplyOutcome,
} from "../store/drafts/AgentReplySend.ts";
import { withdrawApprovedDraft } from "../store/drafts/draftApprovals.ts";
import {
  type DraftHearing,
  listDraftsToHearOf,
  noteDraftHeard,
  noteDraftSession,
  readDraftHearing,
  TAKEN_BACK,
} from "../store/drafts/draftHearing.ts";
import { isDraftHeld, showHeldDraft } from "../store/drafts/heldDraft.ts";
import { filterAccounts } from "./ScopedItem.ts";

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
  /** Whether it only goes out once there is a connection. It can be taken back until then. */
  readonly isWaitingForNetwork: boolean;
  readonly sentAtMs?: number | undefined;
  /** Why the invite of an event does not go out. */
  readonly problem?: MeetingProblem | undefined;
  /** Whether the event is in the calendar already, whatever became of its invite. */
  readonly isInCalendar: boolean;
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
  /** Whether the person left the signature out. */
  readonly isUnsigned?: boolean | undefined;
}

/** Finds files that a connection handed over, and refuses when it did not. */
export type FindFiles = (ids: ReadonlyArray<string>) => ReadonlyArray<OutgoingFile>;

/** A message that answers nothing, as a connection gives it. */
type NewMessage = Pick<MessageRequest, keyof AgentText | "to" | "subject" | "accountId">;

/** An answer, as a connection gives it. */
type NewReply = AgentText & Pick<ReplyRequest, "isQuoted">;

/** A reaction to one message, as a connection gives it. */
type NewReaction = Pick<ReactionRequest, "itemId" | "emoji" | "isOn">;

/** What a connection can do with messages of its own. */
export interface ScopedMessages {
  readonly findFiles: FindFiles;
  /** Leaves a reply waiting for the person, in an account the connection may write drafts in. */
  draftReply(itemId: string, message: NewReply): DraftReplyOutcome;
  /** Leaves a message of its own waiting for the person, at every level that may write drafts. */
  draftMessage(message: NewMessage): DraftMessageOutcome;
  /** Leaves a new event waiting for the person, in a calendar the connection may write drafts in. */
  draftEvent(event: NewEvent): DraftEventOutcome;
  /** Leaves a change to an event waiting for the person, in such a calendar. */
  draftEventChange(change: EventChange): EventChangeOutcome;
  /** Sends a reply without asking, in an account the connection may send from. */
  sendReply(itemId: string, message: NewReply): SendReplyOutcome;
  /** Sends a message of its own without asking, to anyone, in such an account. */
  sendMessage(message: NewMessage): SendMessageOutcome;
  /** Leaves a reaction, or taking one back, waiting for the person. */
  draftReaction(reaction: NewReaction): DraftReactionOutcome;
  /** Reacts, or takes a reaction back, without asking. */
  sendReaction(reaction: NewReaction): SendReactionOutcome;
  /** Adds an event and invites its people without asking, in a calendar the connection may. */
  sendEvent(event: NewEvent): SendEventOutcome;
  /** The words that go out, and the signature that Apple Mail puts under a mail of the account. */
  describeText(message: FinishedMessage): {
    readonly text: string;
    readonly signature?: string | undefined;
  };
  /** A message this connection wrote, and what became of it. */
  read(id: string): OwnMessage | undefined;
  withdraw(id: string): WithdrawOutcome | undefined;
  /** A draft of this connection to change, while it waits. */
  findWaiting(id: string): WaitingDraft | "notWaiting" | undefined;
  edit(draft: WaitingDraft, edit: DraftEdit): DraftEditOutcome;
  /** Whether the person does not see a draft yet. */
  isHeld(id: string): boolean;
  /** What the person made of the text of a draft that waits, when they changed it. */
  readPersonText(id: string): PersonText | undefined;
  /** What it wrote and can still get news about. */
  listToHearOf(): ReadonlyArray<string>;
  readHearing(id: string): DraftHearing | undefined;
  /** Keeps what it heard about a draft, so that it is told once. */
  noteHeard(id: string, mark: string): void;
  /** Keeps which of the chats that share the connection wrote a draft. */
  noteSession(id: string, session: string): void;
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
  readonly kind: string;
  readonly outboxKind: string | null;
  readonly outboxReason: string | null;
  readonly isMade: number;
  readonly heldAs: string | null;
}

const OUTBOX_STATES: Readonly<Record<string, OwnMessageState>> = {
  pending_undo: "goingOut",
  dispatching: "sending",
  uncertain: "sent",
  confirmed: "sent",
  failed: "held",
  staged_no_send: "held",
};

function readState({ outboxState, draftState, place, heldAs }: OwnMessageRow): OwnMessageState {
  if (outboxState === "cancelled") return heldAs === "uncertain" ? "sent" : "discarded";
  const inOutbox = OUTBOX_STATES[outboxState ?? ""];
  if (inOutbox !== undefined) return inOutbox;
  const isWaiting = draftState === "pending_review" && place !== null && place !== "deleted";
  return isWaiting ? "waiting" : "discarded";
}

function readProblem({
  kind,
  outboxKind,
  outboxState,
  outboxReason,
  isMade,
}: OwnMessageRow): MeetingProblem | undefined {
  if (kind !== "event" || outboxKind === null || outboxState === null) return undefined;
  return readNewEventProblem(
    { kind: outboxKind, state: outboxState, provider_ref: outboxReason },
    isMade === 1,
  );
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
            o.payload_json ->> '$.sentByAgent' AS sentByAgent, d.kind,
            o.kind AS outboxKind, o.provider_ref AS outboxReason,
            o.payload_json ->> '$.made' IS NOT NULL AS isMade,
            o.payload_json ->> '$.heldAs' AS heldAs
     FROM drafts d LEFT JOIN inbox_items n ON n.id = d.inbox_id
     LEFT JOIN outbox o ON o.payload_json ->> '$.inboxId' = d.inbox_id 
       AND (o.state != 'cancelled' OR o.payload_json ->> '$.heldAs' = 'uncertain'
         OR o.payload_json ->> '$.made' IS NOT NULL)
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
    isInCalendar: row.isMade === 1,
    problem: readProblem(row),
    isWaitingForNetwork: row.outboxId !== null && waitsForNetwork(store, row.outboxId),
    sentAtMs: state === "sent" ? (row.updatedAt ?? undefined) : undefined,
  };
}

/**
 * Takes back a message this connection wrote, while it waits for the person or for a connection.
 * What the person approved is theirs to stop. Returns what it was, or nothing when it is not a
 * message of this connection.
 */
function withdrawOwnMessage(
  store: StoreDb,
  request: OwnMessageRequest,
): WithdrawOutcome | undefined {
  return store.transaction(() => {
    const message = readOwnMessage(store, request);
    if (message === undefined) return undefined;
    const isStoppable =
      message.isWaitingForNetwork && message.isSentByAgent && !message.isInCalendar;
    if (message.state !== "waiting" && !isStoppable) return { message, isWithdrawn: false };
    if (isStoppable) withdrawApprovedDraft(store, message.id);
    setInboxItemState(store, { id: message.id, state: "deleted" });
    noteDraftHeard(store, request, TAKEN_BACK);
    return { message, isWithdrawn: true };
  });
}

type MessageGrant = Omit<Parameters<typeof sendAgentReply>[1], "itemId" | keyof AgentText> & {
  readonly findFiles: FindFiles;
  readonly readSignature: (accountId: string) => string | undefined;
};

/** Opens the messages of one connection, in the accounts it still reads. */
export function openScopedMessages(store: StoreDb, grant: MessageGrant): ScopedMessages {
  const { connectionId, session, accountIds, rights } = grant;
  const drafting = { connectionId, session, accountIds, allowedIds: rights.draft };
  return {
    findFiles: grant.findFiles,
    draftReply: (itemId, message) =>
      createAgentReplyDraft(store, { ...message, ...drafting, itemId }),
    draftMessage: (message) => createAgentMessageDraft(store, { ...message, ...drafting }),
    draftEvent: (event) =>
      createAgentEventDraft(store, { ...event, connectionId, allowedIds: rights.draft }),
    draftEventChange: (change) =>
      createAgentEventChange(store, { ...change, connectionId, allowedIds: rights.draft }),
    sendReply: (itemId, message) => sendAgentReply(store, { ...grant, ...message, itemId }),
    sendMessage: (message) => sendAgentMessage(store, { ...grant, ...message }),
    draftReaction: (reaction) => createAgentReactionDraft(store, { ...reaction, ...drafting }),
    sendReaction: (reaction) => sendAgentReaction(store, { ...grant, ...reaction }),
    sendEvent: (event) => sendAgentEvent(store, { ...grant, event }),
    describeText: ({ accountId, channelId, text, isUnsigned = false }) => {
      if (channelId !== undefined || isUnsigned) return { text };
      return { text, signature: grant.readSignature(accountId) || undefined };
    },
    read: (id) => readOwnMessage(store, { ...grant, id }),
    withdraw: (id) => withdrawOwnMessage(store, { ...grant, id }),
    findWaiting: (id) => {
      const message = readOwnMessage(store, { ...grant, id });
      if (message === undefined) return undefined;
      if (message.state !== "waiting") return "notWaiting";
      return readWaitingDraft(store, id) ?? "notWaiting";
    },
    edit: (draft, edit) => {
      const outcome = editWaitingDraft(store, draft, { edit, allowedIds: rights.draft });
      if (outcome.ok) showHeldDraft(store, draft.id);
      return outcome;
    },
    isHeld: (id) => isDraftHeld(store, id),
    readPersonText: (id) => {
      const draft = readWaitingDraft(store, id);
      return draft?.isTextChangedHere === true ? describePersonText(draft) : undefined;
    },
    listToHearOf: () => listDraftsToHearOf(store, connectionId),
    readHearing: (id) => readDraftHearing(store, { connectionId, id }),
    noteHeard: (id, mark) => noteDraftHeard(store, { connectionId, id }, mark),
    noteSession: (id, session) => noteDraftSession(store, { connectionId, id }, session),
  };
}
