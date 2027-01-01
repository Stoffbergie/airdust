import type { AgentRights } from "@airdust/contracts";

import type { StoreDb } from "../../../../store/StoreDb.ts";
import type { SignedMail } from "../../../outbox/mail/mailSignature.ts";
import { stageApproveAgentDraft } from "../../../writing/store/DraftMutations.ts";
import type { AgentText } from "./agentDraftRow.ts";
import { createAgentEventDraft, type DraftEventOutcome, type NewEvent } from "./AgentEventDraft.ts";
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

type Outcome = DraftReplyOutcome | DraftMessageOutcome | DraftReactionOutcome | DraftEventOutcome;
type Written<T extends Outcome> = Extract<T, { readonly ok: true }>;
type Refused<T extends Outcome> = Extract<T, { readonly ok: false }>;

/** What goes out unless the person stops it, or why there is nothing. */
type SendOutcome<T extends Outcome> =
  | (Written<T> & { readonly outboxId: string; readonly mailInboxId?: string | undefined })
  | Refused<T>
  | { readonly ok: false; readonly problem: "sendingOff" };

export type SendReplyOutcome = SendOutcome<DraftReplyOutcome>;
export type SendMessageOutcome = SendOutcome<DraftMessageOutcome>;
export type SendReactionOutcome = SendOutcome<DraftReactionOutcome>;
export type SendEventOutcome =
  | SendOutcome<DraftEventOutcome>
  | { readonly ok: false; readonly problem: "changesOff" };

interface Sender {
  readonly connectionId: string;
  readonly session: string | undefined;
  readonly accountIds: ReadonlyArray<string>;
  readonly rights: AgentRights;
  readonly sign: (accountId: string) => SignedMail;
}

/**
 * Queues what a connection sends without asking. It is a draft that nobody approved, so stopping it
 * leaves the draft. Everything it depends on is looked at again when it goes out.
 */
function sendUnseen<T extends Outcome>(
  store: StoreDb,
  sign: Sender["sign"],
  write: () => Written<T> | Refused<T>,
): SendOutcome<T> {
  if (!store.allowSend) return { ok: false, problem: "sendingOff" };
  return store.transaction(() => {
    const draft = write();
    if (!draft.ok) return draft;
    const queued = stageApproveAgentDraft(store, draft.id, { sign, isSentByAgent: true });
    if (queued === undefined) throw new Error("This message could not be queued");
    return { ...draft, outboxId: queued.outboxId, mailInboxId: queued.mailInboxId };
  });
}

/** Queues a reply that a connection sends without asking. */
export function sendAgentReply(
  store: StoreDb,
  { rights, sign, ...reply }: Sender & AgentText & { readonly itemId: string },
): SendReplyOutcome {
  return sendUnseen<DraftReplyOutcome>(store, sign, () =>
    createAgentReplyDraft(store, { ...reply, allowedIds: rights.write, isSentUnseen: true }),
  );
}

/** Queues a new message that a connection sends without asking, to anyone. */
export function sendAgentMessage(
  store: StoreDb,
  { rights, sign, ...message }: Sender & Omit<MessageRequest, "allowedIds" | "isSentUnseen">,
): SendMessageOutcome {
  return sendUnseen<DraftMessageOutcome>(store, sign, () =>
    createAgentMessageDraft(store, { ...message, allowedIds: rights.write, isSentUnseen: true }),
  );
}

/** Queues a reaction that a connection adds or takes back without asking. */
export function sendAgentReaction(
  store: StoreDb,
  { rights, sign, ...reaction }: Sender & Omit<ReactionRequest, "allowedIds" | "isSentUnseen">,
): SendReactionOutcome {
  return sendUnseen<DraftReactionOutcome>(store, sign, () =>
    createAgentReactionDraft(store, { ...reaction, allowedIds: rights.write, isSentUnseen: true }),
  );
}

/** Queues an event that a connection adds without asking, with the invites for its people. */
export function sendAgentEvent(
  store: StoreDb,
  { rights, sign, connectionId, event }: Sender & { readonly event: NewEvent },
): SendEventOutcome {
  if (!store.safety.allowCalendarChanges) return { ok: false, problem: "changesOff" };
  return sendUnseen<DraftEventOutcome>(store, sign, () =>
    createAgentEventDraft(store, {
      ...event,
      connectionId,
      allowedIds: rights.write,
      isSentUnseen: true,
    }),
  );
}
