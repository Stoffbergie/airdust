import type { WhatsAppSendingView } from "@airdust/contracts";

import { hideWhatsApp, readWhatsAppState, showWhatsApp } from "../adapters/whatsapp/whatsappApp.ts";
import { findSendShortcut, offerSendShortcut } from "../adapters/whatsapp/whatsappShortcut.ts";
import { hasWindowAccess } from "../adapters/whatsapp/whatsappWindow.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

async function readSending(ctx: DaemonRpcContext): Promise<WhatsAppSendingView> {
  if (ctx.mode !== "live") {
    return { hasShortcut: true, mayUseWindow: true, app: "hidden" };
  }
  const [shortcutId, mayUseWindow, app] = await Promise.all([
    findSendShortcut(),
    hasWindowAccess(),
    readWhatsAppState(),
  ]);
  return { hasShortcut: shortcutId !== undefined, mayUseWindow, app };
}

/** What sending with WhatsApp needs on this Mac, registered on `DaemonRpcHandlers`. */
export const WHATSAPP_RPC_HANDLERS: Record<string, RpcHandler> = {
  "whatsapp.readSending": readSending,
  "whatsapp.offerShortcut": async (ctx) => {
    if (ctx.mode === "live") await offerSendShortcut();
    return { ok: true };
  },
  "whatsapp.setAppShown": async (ctx, p) => {
    if (ctx.mode === "live") await (p["isShown"] === true ? showWhatsApp() : hideWhatsApp());
    return { ok: true };
  },
  "whatsapp.askForWindow": async (ctx) => ({
    isAllowed: ctx.mode !== "live" || (await hasWindowAccess(true)),
  }),
};
