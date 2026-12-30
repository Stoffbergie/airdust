import { KnownFailure } from "@airdust/shared/knownFailure";

import { prepareForward } from "../outbox/forwardMail.ts";
import { readMailSignature, signMail } from "../outbox/mailSignature.ts";
import {
  copyRecentFile,
  keepOutgoingFiles,
  listRecentFiles,
  requireOutgoingFiles,
} from "../outbox/outgoingFiles.ts";
import {
  queryMailMessagesWithReplyTargets,
  queryMailThreadWithReplyTargets,
} from "../outbox/replyContext.ts";
import { readSendsAt } from "../outbox/sendGrace.ts";
import { sendOnce } from "../outbox/sendOnce.ts";
import { requireMailThread, stageReplyToThread } from "../outbox/stageReply.ts";
import { readMessageText } from "../outbox/writtenContent.ts";
import { stageNewMail, validateMailRecipients } from "../store/InboxMutations.ts";
import { COMPOSER_RPC_HANDLERS } from "./composerRpcHandlers.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { listMoveFolders } from "./mailFolderMove.ts";
import {
  listMailFolderRpc,
  optStr,
  requireActiveAccountId,
  resolveMailAccount,
  str,
} from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** Has a message that was just queued go out, and answers when that is, if it is known. */
export function reportStaged(
  ctx: DaemonRpcContext,
  staged: { readonly outboxId: string; readonly state: string },
): unknown {
  ctx.onOutboxStaged?.();
  ctx.onMutate();
  return { ...staged, sendsAt: readSendsAt(ctx.store, staged.outboxId) };
}

/** RPC handlers that read, prepare and queue mail, registered on `DaemonRpcHandlers`. */
export const MAIL_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...COMPOSER_RPC_HANDLERS,
  "mail.getDetail": (ctx, p) =>
    queryMailThreadWithReplyTargets(ctx.store, str(p, "inboxId"), ctx.nowMs()) ?? null,
  "mail.getMessage": (ctx, p) => {
    const messageIds = new Set([str(p, "messageId")]);
    const [message] = queryMailMessagesWithReplyTargets(
      ctx.store,
      str(p, "inboxId"),
      messageIds,
      ctx.nowMs(),
    );
    return message ?? null;
  },
  "mail.getMessages": (ctx, p) => {
    const messageIds = new Set(Array.isArray(p["messageIds"]) ? p["messageIds"].map(String) : []);
    return queryMailMessagesWithReplyTargets(ctx.store, str(p, "inboxId"), messageIds, ctx.nowMs());
  },
  "mail.setAppShown": async (ctx, p) => {
    await (p["isShown"] === true ? ctx.quietMail?.show() : ctx.quietMail?.hide());
    ctx.onMutate();
    return { ok: true };
  },
  "mail.restartApp": async (ctx) => {
    const isRestarted = await ctx.quietMail?.restart();
    if (isRestarted !== true)
      throw new KnownFailure(
        "Apple Mail was not restarted. It is no longer hidden, or is sending a mail",
      );
    return { ok: true };
  },
  "mail.listFolder": (ctx, p) =>
    listMailFolderRpc(ctx.store, ctx.mode === "live" ? ctx.nowMs() : undefined, p),
  "mail.listMoveFolders": (ctx, p) => listMoveFolders(ctx, str(p, "inboxId")),
  "mail.getSignature": (ctx, p) => {
    const accountId = str(p, "accountId");
    const signature = ctx.mode === "live" ? readMailSignature(accountId) : undefined;
    return signature === undefined ? null : { html: signature.html };
  },
  "mail.keepFiles": (ctx, p) => {
    const ids = Array.isArray(p["ids"]) ? p["ids"].map(String) : [];
    keepOutgoingFiles(ctx.dataDir, ids);
    return { ok: true };
  },
  "mail.listRecentFiles": (ctx, p) =>
    listRecentFiles(ctx.store, ctx.dataDir, requireActiveAccountId(ctx.store, p)),
  "mail.attachRecentFile": (ctx, p) =>
    copyRecentFile(ctx.store, ctx.dataDir, {
      accountId: requireActiveAccountId(ctx.store, p),
      fileId: str(p, "fileId"),
    }),
  "mail.stageReply": (ctx, p) => {
    const inboxId = str(p, "inboxId");
    const { bcc, ...withoutBcc } = p;
    const once = bcc === "" ? withoutBcc : p;
    const queue = () => {
      const thread = requireMailThread(ctx.store, inboxId);
      return stageReplyToThread(ctx.store, ctx.dataDir, {
        inboxId,
        thread,
        sign: () => signMail(ctx, thread.accountId, p["withSignature"]),
        ...readMessageText(p),
        to: optStr(p, "to"),
        cc: str(p, "cc"),
        bcc: str(p, "bcc"),
        subject: optStr(p, "subject"),
        replyToItemId: optStr(p, "replyToItemId"),
        replyMode: optStr(p, "replyMode"),
        attachments: requireOutgoingFiles(ctx.dataDir, p["attachments"]),
      });
    };
    return reportStaged(ctx, sendOnce(ctx.store, once, queue));
  },
  "mail.prepareForward": (ctx, p) =>
    prepareForward(ctx.store, ctx.dataDir, {
      inboxId: str(p, "inboxId"),
      itemId: optStr(p, "itemId"),
      openedItemId: optStr(p, "openedItemId"),
    }),
  "mail.stageNew": (ctx, p) => {
    const queue = () => {
      const account = resolveMailAccount(ctx.store, p);
      const recipients = { to: str(p, "to"), cc: str(p, "cc"), bcc: str(p, "bcc") };
      validateMailRecipients(recipients);
      return stageNewMail(ctx.store, {
        ...account,
        ...signMail(ctx, account.accountId, p["withSignature"]),
        ...recipients,
        subject: str(p, "subject"),
        ...readMessageText(p),
        attachments: requireOutgoingFiles(ctx.dataDir, p["attachments"]),
        original: requireOutgoingFiles(ctx.dataDir, p["original"] && [p["original"]])[0],
      });
    };
    return reportStaged(ctx, sendOnce(ctx.store, p, queue));
  },
};
