/** A `ref` that puts the keyboard on a button as soon as it shows. */
export function focusOnShow(button: HTMLElement | null): void {
  button?.focus();
}
