import { useEffect, useRef } from "react";

/**
 * Actions keyed by lower-case `KeyboardEvent.key`, with `mod+` before it for one that goes with
 * Command or Control. A missing action leaves the key alone.
 */
export type KeyActions = Readonly<Record<string, (() => void) | undefined>>;

/** How long someone who typed counts as still typing. */
export const TYPING_PAUSE_MS = 500;
let typingUntil = 0;

const REPEATABLE_KEYS = new Set(["j", "k", "arrowdown", "arrowup"]);

const ARROW_KEY_ROLES =
  '[role="listbox"], [role="combobox"], [role="tablist"], [role="radiogroup"], [role="separator"], [role="slider"], [data-handles-arrows], video, audio';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest('[contenteditable="true"]') !== null) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

function readKeyName(event: KeyboardEvent): string | undefined {
  const key = event.key.toLowerCase();
  const hasCommand = event.metaKey || event.ctrlKey;
  if (event.altKey || (hasCommand && event.shiftKey)) return undefined;
  return hasCommand ? `mod+${key}` : key;
}

function isArrowForFocusedList(key: string): boolean {
  return key.startsWith("arrow") && Boolean(document.activeElement?.closest(ARROW_KEY_ROLES));
}

/**
 * Binds single keys while no field, menu or dialog has the keyboard. Someone who types on when
 * their field goes away is still typing until they pause or press a key that is not a character. A
 * key that something on the page already took, such as the rows of a search, is left alone.
 */
export function useSingleKeyShortcuts(enabled: boolean, actions: KeyActions): void {
  const latest = useRef({ enabled, actions });
  useEffect(() => {
    latest.current = { enabled, actions };
  }, [enabled, actions]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target) || event.timeStamp < typingUntil) {
        typingUntil = event.key.length === 1 ? event.timeStamp + TYPING_PAUSE_MS : 0;
        return;
      }
      const key = readKeyName(event);
      if (!latest.current.enabled || event.defaultPrevented || key === undefined) return;
      if (event.repeat && !REPEATABLE_KEYS.has(key)) return;
      if (document.querySelector('dialog[open], [role="dialog"], [role="menu"]') !== null) return;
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
