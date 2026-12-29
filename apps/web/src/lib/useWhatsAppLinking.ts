import { useEffect, useState } from "react";

import { linkWhatsApp, readWhatsAppLink, stopLinkingWhatsApp } from "./desktopHost.ts";
import { lookAtWhatsAppSetup, noteWhatsAppLinked } from "./whatsappSending.ts";

/** How far linking WhatsApp is, with the code to scan as a picture while there is one. */
export type WhatsAppLinking =
  | { readonly step: "starting" | "scanned" | "linked" | "failed" }
  | { readonly step: "code"; readonly picture: string };

/** Shows codes to link WhatsApp with for as long as this is on screen, unless it is linked. */
export function useWhatsAppLinking(): {
  readonly linking: WhatsAppLinking;
  readonly tryAgain: () => void;
} {
  const [linking, setLinking] = useState<WhatsAppLinking>({ step: "starting" });
  const [isTrying, setIsTrying] = useState(true);
  useEffect(() => {
    if (!isTrying) return;
    let isCurrent = true;
    const change = (next: WhatsAppLinking) => {
      if (isCurrent) setLinking(next);
    };
    const fail = () => {
      change({ step: "failed" });
      if (isCurrent) setIsTrying(false);
    };
    const link = async () => {
      const wasLinked = await readWhatsAppLink();
      if (!isCurrent) return;
      if (wasLinked === true) {
        change({ step: "linked" });
        await lookAtWhatsAppSetup();
        return;
      }
      const isLinked = await linkWhatsApp((picture) =>
        change(picture === undefined ? { step: "scanned" } : { step: "code", picture }),
      );
      if (!isLinked) {
        fail();
        return;
      }
      change({ step: "linked" });
      await noteWhatsAppLinked();
    };
    link().catch(fail);
    return () => {
      isCurrent = false;
      stopLinkingWhatsApp();
    };
  }, [isTrying]);
  const tryAgain = () => {
    setLinking({ step: "starting" });
    setIsTrying(true);
  };
  return { linking, tryAgain };
}
