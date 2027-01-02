import { readPlainText } from "@airdust/shared/writing/writtenText";

import type { AppOnThisMac, ChatAppModule } from "../appModule.ts";
import { toShownEmoji } from "../emoji/emojiLook.ts";
import { openChatWithNumber } from "./chatWithNumber.ts";
import {
  isWhatsAppUnlocked,
  listWhatsAppJobs,
  lockWhatsApp,
  syncLiveWhatsApp,
  unlockWhatsApp,
} from "./syncWhatsapp.ts";
import { isInWhatsAppAlbum } from "./whatsappAlbums.ts";
import { fetchWhatsAppFile, isWhatsAppMedia } from "./whatsappFiles.ts";
import { hasWhatsAppChats, whatsAppChatsPath } from "./whatsappFolder.ts";
import { describePhone } from "./whatsappIds.ts";
import { WHATSAPP_RPC_HANDLERS } from "./whatsappRpcHandlers.ts";
import { requireWhatsAppLength } from "./whatsappWritten.ts";
import { WHATSAPP_QUOTE_PROBLEMS, WHATSAPP_REASONS } from "./window/whatsappReasons.ts";
import { sendWhatsAppOutboxRow } from "./window/whatsappSend.ts";
import { canQuoteInWhatsApp, canSendTexts } from "./window/whatsappWays.ts";

const OFFER_ID = "whatsapp:local:detected";

function findWhatsAppOnThisMac(): AppOnThisMac | undefined {
  if (!hasWhatsAppChats()) return undefined;
  return {
    accountId: OFFER_ID,
    displayName: "WhatsApp (unlock to sync)",
    address: "WhatsApp on this Mac",
    isPersonal: true,
  };
}

export const whatsappModule: ChatAppModule = {
  id: "whatsapp",
  signIn: {
    unlock: unlockWhatsApp,
    isUnlocked: isWhatsAppUnlocked,
    lock: lockWhatsApp,
    findOnThisMac: findWhatsAppOnThisMac,
    withdrawnOfferId: OFFER_ID,
  },
  listJobs: listWhatsAppJobs,
  listDatabases: () => [whatsAppChatsPath()],
  rpcHandlers: WHATSAPP_RPC_HANDLERS,
  canSendTexts,
  canQuoteForAgent: canQuoteInWhatsApp,
  canQuoteMessage: (store, itemId) => !isInWhatsAppAlbum(store, itemId),
  unsentReasons: WHATSAPP_REASONS,
  quoteProblems: WHATSAPP_QUOTE_PROBLEMS,
  openChatWithNumber,
  describeUnnamed: describePhone,
  filesOnMac: { has: isWhatsAppMedia, fetch: fetchWhatsAppFile },
  sync: syncLiveWhatsApp,
  outbox: { gapMs: 0, deliver: sendWhatsAppOutboxRow },
  requireLength: ({ body, written }) => requireWhatsAppLength(written ?? readPlainText(body)),
  reactions: { canUse: () => true, toShown: toShownEmoji },
};
