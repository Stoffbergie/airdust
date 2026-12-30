import { useEffect, useState } from "react";

import { isDefaultEmailApp, makeDefaultEmailApp } from "./desktopHost.ts";
import { showFailureNotice } from "./notices.ts";

/**
 * Whether email links open in Airdust, or undefined where that cannot be chosen. Looks again when
 * the window comes back, as macOS may ask first and another app can take over.
 */
export function useDefaultEmailApp() {
  const [isDefault, setIsDefault] = useState<boolean>();
  useEffect(() => {
    const look = () => void isDefaultEmailApp().then(setIsDefault, () => undefined);
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);
  const makeDefault = async () => {
    const isAccepted = await makeDefaultEmailApp().catch(() => false);
    if (!isAccepted) {
      showFailureNotice({
        text: "macOS did not change this. Choose Airdust in Apple Mail, under Settings, General",
      });
    }
    setIsDefault(await isDefaultEmailApp().catch(() => isDefault));
  };
  return { isDefault, makeDefault };
}
