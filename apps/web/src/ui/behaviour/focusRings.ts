const root = document.documentElement;

function showFocusRings(): void {
  delete root.dataset["ringsWait"];
}

/** Focuses something that needs attention, with its ring also after a click. */
export function focusWithRing(element: HTMLElement | null): void {
  showFocusRings();
  element?.focus({ focusVisible: true });
}

function movesFocus(event: KeyboardEvent): boolean {
  if (event.key === "Tab") return true;
  const isInMenu = event.target instanceof Element && event.target.closest("[role=menu]") !== null;
  return isInMenu && /^(Arrow|Home|End)/.test(event.key);
}

/**
 * Shows focus rings to someone who moves around with the keyboard. The browser also draws one on
 * whatever was clicked last as soon as any shortcut is pressed, so after a click they wait for a
 * key that moves the focus.
 */
export function showFocusRingsForKeysOnly(): void {
  window.addEventListener(
    "pointerdown",
    () => {
      root.dataset["ringsWait"] = "true";
    },
    { capture: true },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (movesFocus(event)) showFocusRings();
    },
    { capture: true },
  );
}
