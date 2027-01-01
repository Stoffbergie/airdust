import { useEffect, useRef, useState } from "react";

import { readStoredBool, writeStored } from "../../ui/behaviour/storedChoices.ts";
import {
  getDesktopShellPrefs,
  isDesktopHost,
  setDesktopLaunchAtLogin,
} from "../../window/desktopHost.ts";
import { endTold } from "../../window/headerNotices.ts";
import { showFailureNotice } from "../../window/notices.ts";

const NOTICE_ID = "launch-at-login";
const STORED = "airdust.launchAtLogin";

/**
 * Whether Airdust opens at login. macOS keeps this, so it is read again when the window comes back,
 * as it can be changed in System Settings too.
 */
export function useLaunchAtLogin() {
  const [launchAtLogin, setLaunchState] = useState(() => readStoredBool(STORED, false));
  const refusedRef = useRef<boolean>(undefined);
  const choicesRef = useRef(0);
  useEffect(() => {
    if (!isDesktopHost()) return;
    const look = async () => {
      const choicesBefore = choicesRef.current;
      const prefs = await getDesktopShellPrefs();
      if (prefs === null || choicesRef.current !== choicesBefore) return;
      setLaunchState(prefs.launchAtLogin);
      writeStored(STORED, String(prefs.launchAtLogin));
      if (prefs.launchAtLogin === refusedRef.current) endTold(NOTICE_ID);
    };
    const onFocus = () => void look();
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  const save = async (next: boolean) => {
    choicesRef.current += 1;
    setLaunchState(next);
    const isSaved = !isDesktopHost() || (await setDesktopLaunchAtLogin(next).catch(() => false));
    choicesRef.current += 1;
    if (isSaved) {
      writeStored(STORED, String(next));
      endTold(NOTICE_ID);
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
