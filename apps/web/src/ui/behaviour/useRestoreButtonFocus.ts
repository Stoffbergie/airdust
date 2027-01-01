import { useEffect, useRef } from "react";

/**
 * Keeps a button ref and puts keyboard focus back on it when a busy state that replaced it ends, as
 * long as focus was on that button when activated and nothing else took focus meanwhile.
 */
export function useRestoreButtonFocus(isBusy: boolean) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasBusyRef = useRef(isBusy);
  const restoreFocusRef = useRef(false);

  useEffect(() => {
    if (wasBusyRef.current && !isBusy && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      if (document.activeElement === document.body) {
        buttonRef.current?.focus();
      }
    }
    wasBusyRef.current = isBusy;
  }, [isBusy]);

  const rememberFocus = () => {
    const hadFocus = document.activeElement === buttonRef.current;
    restoreFocusRef.current = hadFocus;
    return hadFocus;
  };

  return { buttonRef, rememberFocus };
}
