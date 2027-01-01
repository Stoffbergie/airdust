import { readPlainText } from "@airdust/shared/writtenText";

import type { AppOnThisMac, ChatAppModule } from "../appModule.ts";
import { toShownEmoji } from "../emojiLook.ts";
import {
  isWhatsAppUnlocked,
  listWhatsAppJobs,
  lockWhatsApp,
  syncLiveWhatsApp,
  unlockWhatsApp,
} from "./syncWhatsapp.ts";
import { hasWhatsAppChats } from "./whatsappFolder.ts";
import { requireWhatsAppLength } from "./whatsappWritten.ts";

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
  sync: syncLiveWhatsApp,
  requireLength: ({ body, written }) => requireWhatsAppLength(written ?? readPlainText(body)),
  reactions: { canUse: () => true, toShown: toShownEmoji },
};
