import { useEffect, useLayoutEffect, useRef } from "react";

export const DISMISS_MENUS_EVENT = "airdust:dismiss-menus";

/** Closes open portal menus, popovers, and previews when something opens over them. */
export function dismissOpenMenus(): void {
  window.dispatchEvent(new Event(DISMISS_MENUS_EVENT));
}

/** Runs `onDismiss` whenever `dismissOpenMenus()` fires while `isOpen` is true. */
export function useDismissOnCover(isOpen: boolean, onDismiss: () => void): void {
  const stateRef = useRef({ isOpen, onDismiss });
  useLayoutEffect(() => {
    stateRef.current = { isOpen, onDismiss };
  }, [isOpen, onDismiss]);
  useEffect(() => {
    const handle = () => {
      if (stateRef.current.isOpen) stateRef.current.onDismiss();
    };
    window.addEventListener(DISMISS_MENUS_EVENT, handle);
    return () => window.removeEventListener(DISMISS_MENUS_EVENT, handle);
  }, []);
}
