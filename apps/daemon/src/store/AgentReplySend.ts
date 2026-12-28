import type { AgentRights } from "@airdust/contracts";

import type { SignedMail } from "../outbox/mailSignature.ts";
import { createAgentReplyDraft } from "./AgentReplyDraft.ts";
import type { DraftReplyOutcome } from "./agentReplyRequest.ts";
import { stageApproveAgentDraft } from "./DraftMutations.ts";
import type { StoreDb } from "./StoreDb.ts";

type WrittenReply = Extract<DraftReplyOutcome, { readonly ok: true }>;

/** A reply that goes out unless the person stops it, or why there is none. */
export type SendReplyOutcome =
  | (WrittenReply & { readonly outboxId: string; readonly mailInboxId?: string | undefined })
  | Extract<DraftReplyOutcome, { readonly ok: false }>
  | { readonly ok: false; readonly problem: "sendingOff" };

/**
 * Queues a reply that a connection sends without asking. It is a draft that nobody approved, so
 * stopping it leaves the draft. Everything it depends on is looked at again when it goes out.
 */
export function sendAgentReply(
  store: StoreDb,
  request: {
    readonly connectionId: string;
    readonly accountIds: ReadonlyArray<string>;
    readonly rights: AgentRights;
    readonly itemId: string;
    readonly text: string;
    readonly sign: (accountId: string) => SignedMail;
  },
): SendReplyOutcome {
  if (!store.allowSend) return { ok: false, problem: "sendingOff" };
  const { rights, sign, ...reply } = request;
  return store.transaction(() => {
    const draft = createAgentReplyDraft(store, {
      ...reply,
      allowedIds: rights.write,
      sendPolicy: rights.sendPolicy,
    });
    if (!draft.ok) return draft;
    const queued = stageApproveAgentDraft(store, draft.id, { sign, isSentByAgent: true });
    if (queued === undefined) throw new Error("This reply could not be queued");
    return { ...draft, outboxId: queued.outboxId, mailInboxId: queued.mailInboxId };
  });
}
