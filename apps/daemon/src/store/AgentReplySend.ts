import type { AgentRights } from "@airdust/contracts";

import type { SignedMail } from "../outbox/mailSignature.ts";
import {
  createAgentMessageDraft,
  type DraftMessageOutcome,
  type MessageRequest,
} from "./AgentMessageDraft.ts";
import { createAgentReplyDraft } from "./AgentReplyDraft.ts";
import type { DraftReplyOutcome } from "./agentReplyRequest.ts";
import { stageApproveAgentDraft } from "./DraftMutations.ts";
import type { StoreDb } from "./StoreDb.ts";

type Outcome = DraftReplyOutcome | DraftMessageOutcome;
type Written<T extends Outcome> = Extract<T, { readonly ok: true }>;
type Refused<T extends Outcome> = Extract<T, { readonly ok: false }>;

/** What goes out unless the person stops it, or why there is nothing. */
type SendOutcome<T extends Outcome> =
  | (Written<T> & { readonly outboxId: string; readonly mailInboxId?: string | undefined })
  | Refused<T>
  | { readonly ok: false; readonly problem: "sendingOff" };

export type SendReplyOutcome = SendOutcome<DraftReplyOutcome>;
export type SendMessageOutcome = SendOutcome<DraftMessageOutcome>;

interface Sender {
  readonly connectionId: string;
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
  { rights, sign, ...reply }: Sender & { readonly itemId: string; readonly text: string },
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
