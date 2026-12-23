import { useEffect, useRef } from "react";

/** Actions keyed by lower-case `KeyboardEvent.key`. A missing action leaves the key alone. */
export type KeyActions = Readonly<Record<string, (() => void) | undefined>>;

const REPEATABLE_KEYS = new Set(["j", "k", "arrowdown", "arrowup"]);

const ARROW_KEY_ROLES = '[role="listbox"], [role="combobox"], [role="tablist"], [role="separator"]';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

function isArrowForFocusedList(key: string): boolean {
  return key.startsWith("arrow") && Boolean(document.activeElement?.closest(ARROW_KEY_ROLES));
}

/** Binds single keys while no field, menu or dialog has the keyboard. */
export function useSingleKeyShortcuts(enabled: boolean, actions: KeyActions): void {
  const latest = useRef({ enabled, actions });
  useEffect(() => {
    latest.current = { enabled, actions };
  }, [enabled, actions]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!latest.current.enabled || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.repeat && !REPEATABLE_KEYS.has(key)) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]') !== null) return;
      if (isArrowForFocusedList(key)) return;
      const action = latest.current.actions[key];
      if (action === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
