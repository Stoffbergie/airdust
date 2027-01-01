import { useEffect, useState } from "react";

import { isDefaultEmailApp, makeDefaultEmailApp } from "../../window/desktopHost.ts";
import { endTold } from "../../window/headerNotices.ts";
import { showFailureNotice } from "../../window/notices.ts";

const NOTICE_ID = "default-email-app";

/**
 * Whether email links open in Airdust, or undefined where that cannot be chosen. Looks again when
 * the window comes back, as macOS may ask first and another app can take over.
 */
export function useDefaultEmailApp() {
  const [isDefault, setIsDefault] = useState<boolean>();
  useEffect(() => {
    const look = async () => {
      const isChosen = await isDefaultEmailApp().catch(() => undefined);
      if (isChosen === undefined) return;
      if (isChosen) endTold(NOTICE_ID);
      setIsDefault(isChosen);
    };
    const onFocus = () => void look();
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  const makeDefault = async () => {
    const isAccepted = await makeDefaultEmailApp().catch(() => false);
    if (!isAccepted) {
      showFailureNotice(
        {
          text: "macOS did not change this. Choose Airdust in Apple Mail, under Settings, General",
        },
        NOTICE_ID,
      );
    }
    setIsDefault(await isDefaultEmailApp().catch(() => isDefault));
  };
  return { isDefault, makeDefault };
}
