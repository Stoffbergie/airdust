import type { WhatsAppSendingView } from "@airdust/contracts";

import { findSendShortcut, offerSendShortcut } from "../adapters/whatsapp/whatsappShortcut.ts";
import { mayUseWindows } from "../adapters/whatsapp/whatsappWindow.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

async function readSending(ctx: DaemonRpcContext): Promise<WhatsAppSendingView> {
  if (ctx.mode !== "live") return { hasShortcut: true, mayUseWindow: true };
  const [shortcutId, mayUseWindow] = await Promise.all([findSendShortcut(), mayUseWindows()]);
  return { hasShortcut: shortcutId !== undefined, mayUseWindow };
}

/** What sending with WhatsApp needs on this Mac, registered on `DaemonRpcHandlers`. */
export const WHATSAPP_RPC_HANDLERS: Record<string, RpcHandler> = {
  "whatsapp.readSending": readSending,
  "whatsapp.offerShortcut": async (ctx) => {
    if (ctx.mode === "live") await offerSendShortcut();
    return { ok: true };
  },
  "whatsapp.askForWindow": async (ctx) => ({
    isAllowed: ctx.mode !== "live" || (await mayUseWindows(true)),
  }),
};
