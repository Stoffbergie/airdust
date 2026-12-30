import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";

import { getDesktopShellPrefs, isDesktopHost, setDesktopLaunchAtLogin } from "./desktopHost.ts";
import { showFailureNotice } from "./notices.ts";

const NOTICE_ID = "launch-at-login";

/**
 * Whether Airdust opens at login. macOS keeps this, so it is read again when the window comes back,
 * as it can be changed in System Settings too.
 */
export function useLaunchAtLogin() {
  const [launchAtLogin, setLaunchState] = useState(false);
  const refusedRef = useRef<boolean>(undefined);
  useEffect(() => {
    if (!isDesktopHost()) return;
    const look = async () => {
      const prefs = await getDesktopShellPrefs();
      if (prefs === null) return;
      setLaunchState(prefs.launchAtLogin);
      if (prefs.launchAtLogin === refusedRef.current) toast.dismiss(NOTICE_ID);
    };
    const onFocus = () => void look();
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  const save = async (next: boolean) => {
    setLaunchState(next);
    const isSaved = !isDesktopHost() || (await setDesktopLaunchAtLogin(next).catch(() => false));
    if (isSaved) {
      toast.dismiss(NOTICE_ID);
      return;
    }
    refusedRef.current = next;
    setLaunchState(!next);
    showFailureNotice(
      {
        text: "macOS did not change this. Add or remove Airdust in System Settings, under Open at Login",
        settings: "login-items",
      },
      NOTICE_ID,
    );
  };
  return { launchAtLogin, setLaunchAtLogin: (next: boolean) => void save(next) };
}
