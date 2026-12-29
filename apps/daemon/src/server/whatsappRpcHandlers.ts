import type { WhatsAppSendingView } from "@airdust/contracts";

import { isPageLinked } from "../adapters/whatsapp/whatsappPage.ts";
import { findSendShortcut, offerSendShortcut } from "../adapters/whatsapp/whatsappShortcut.ts";
import { hasWindowAccess } from "../adapters/whatsapp/whatsappWindow.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

async function readSending(ctx: DaemonRpcContext): Promise<WhatsAppSendingView> {
  if (ctx.mode !== "live") {
    return { hasShortcut: true, isLinked: false, mayUseWindow: true, hasWindowAccess: true };
  }
  const [shortcutId, hasAccess] = await Promise.all([findSendShortcut(), hasWindowAccess()]);
  const isLinked = isPageLinked();
  return {
    hasShortcut: shortcutId !== undefined,
    isLinked,
    mayUseWindow: hasAccess || isLinked,
    hasWindowAccess: hasAccess,
  };
}

/** What sending with WhatsApp needs on this Mac, registered on `DaemonRpcHandlers`. */
export const WHATSAPP_RPC_HANDLERS: Record<string, RpcHandler> = {
  "whatsapp.readSending": readSending,
  "whatsapp.offerShortcut": async (ctx) => {
    if (ctx.mode === "live") await offerSendShortcut();
    return { ok: true };
  },
  "whatsapp.askForWindow": async (ctx) => ({
    isAllowed: ctx.mode !== "live" || (await hasWindowAccess(true)),
  }),
};
