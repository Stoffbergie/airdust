/** Makes a text box as tall as its text, up to the height where it starts to scroll. */
export function resizeTextarea(el: HTMLTextAreaElement | null): void {
  if (el === null) return;
  el.style.height = "auto";
  el.style.height = `${String(Math.min(160, Math.max(24, el.scrollHeight)))}px`;
}
