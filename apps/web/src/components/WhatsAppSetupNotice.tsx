import { type ReactNode, useState } from "react";

import type { WrittenText } from "@airdust/contracts";

import { hasWords } from "../lib/draftText.ts";
import { needsWhatsAppSetup, useWhatsAppSending } from "../lib/whatsappSending.ts";

function WhatsAppSetupNotice() {
  const { view } = useWhatsAppSending();
  if (view?.hasShortcut !== false) return null;
  return (
    <p role="status" className="px-4 pt-2.5 text-[12.5px] text-ink-secondary">
      Not sent. Set up sending with WhatsApp first.
    </p>
  );
}

/** Keeps a text in its box, and says why above it, until sending with WhatsApp is set up. */
export function useWhatsAppSetupStop(box: {
  readonly messageKey: string;
  readonly accountId: string | undefined;
  readonly allowSend: boolean;
  readonly written: WrittenText;
}): { readonly stopsSend: () => boolean; readonly notice: ReactNode } {
  const [stoppedKey, setStoppedKey] = useState<string>();
  if (stoppedKey !== undefined && !hasWords(box.written)) setStoppedKey(undefined);
  return {
    stopsSend: () => {
      const isStopped = box.allowSend && needsWhatsAppSetup(box.accountId);
      if (isStopped) setStoppedKey(box.messageKey);
      return isStopped;
    },
    notice: stoppedKey === box.messageKey && <WhatsAppSetupNotice />,
  };
}
