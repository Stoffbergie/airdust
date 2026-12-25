/**
 * Shows focus rings to someone who moves around with Tab. The browser also draws one on whatever
 * was clicked last as soon as any shortcut is pressed, so after a click they wait for the next
 * Tab.
 */
export function showFocusRingsForTabOnly(): void {
  const root = document.documentElement;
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
      if (event.key === "Tab") delete root.dataset["ringsWait"];
    },
    { capture: true },
  );
}
