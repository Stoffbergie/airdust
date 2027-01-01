import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { optStr, reportStaged, resolveMailAccount, str } from "../../server/rpcHelpers.ts";
import { chooseDraftSender } from "../agents/store/drafts/draftEvent.ts";
import { giveDraftFeedback } from "../agents/store/drafts/draftHearing.ts";
import { signMail } from "../outbox/mail/mailSignature.ts";
import { readWritten } from "../outbox/writtenContent.ts";
import {
  createLocalAgentDraft,
  hasDraftChanged,
  stageApproveAgentDraft,
  updateAgentDraft,
} from "./store/DraftMutations.ts";
import { TONE_RPC_HANDLERS } from "./toneRpcHandlers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

/**
 * RPC handlers for editing, approving and creating local agent drafts, and for the tone they are
 * written in.
 */
export const DRAFT_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...TONE_RPC_HANDLERS,
  "drafts.update": (ctx, p) => {
    const senderId = optStr(p, "senderId");
    if (senderId !== undefined) {
      chooseDraftSender(ctx.store.db, { inboxId: str(p, "inboxId"), senderId });
      ctx.store.bumpRevision();
      return mutate(ctx);
    }
    updateAgentDraft(ctx.store, {
      inboxId: str(p, "inboxId"),
      closingText: optStr(p, "closingText"),
      shownEdits: typeof p["shownEdits"] === "number" ? p["shownEdits"] : undefined,
      closingWritten:
        "closingWritten" in p ? (readWritten(p["closingWritten"]) ?? null) : undefined,
      withSignature: typeof p["withSignature"] === "boolean" ? p["withSignature"] : undefined,
      toggleClaimId: optStr(p, "toggleClaimId"),
      removeToEmail: optStr(p, "removeToEmail"),
      addToRecipient:
        typeof p["addToRecipient"] === "object" && p["addToRecipient"] !== null
          ? (p["addToRecipient"] as { readonly name: string; readonly email: string })
          : undefined,
    });
    return mutate(ctx);
  },
  "drafts.giveFeedback": (ctx, p) => {
    giveDraftFeedback(ctx.store, { inboxId: str(p, "inboxId"), feedback: str(p, "feedback") });
    return mutate(ctx);
  },
  "drafts.stageApprove": (ctx, p) => {
    const inboxId = str(p, "inboxId");
    const shownText = optStr(p, "shownText");
    const closingWritten = readWritten(p["closingWritten"]);
    const agentEdits = typeof p["shownEdits"] === "number" ? p["shownEdits"] : undefined;
    const shown =
      shownText === undefined
        ? undefined
        : { text: shownText, written: closingWritten, agentEdits };
    if (shown !== undefined && hasDraftChanged(ctx.store, inboxId, shown)) {
      return { state: "changed" };
    }
    const withSignature = typeof p["withSignature"] === "boolean" ? p["withSignature"] : undefined;
    const res = stageApproveAgentDraft(ctx.store, inboxId, {
      sign: (accountId) => signMail(ctx, accountId, p["withSignature"]),
      closingWritten,
      withSignature,
    });
    return res === undefined ? mutate(ctx, null) : reportStaged(ctx, res);
  },
  "drafts.createLocal": (ctx, p) => {
    const acc = resolveMailAccount(ctx.store, p);
    return mutate(ctx, {
      inboxId: createLocalAgentDraft(ctx.store, {
        target: str(p, "target"),
        subject: str(p, "subject"),
        body: str(p, "body"),
        accountId: acc.accountId,
        accountAddress: acc.accountAddress,
      }),
    });
  },
};
