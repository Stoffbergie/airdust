const EDGE_GAP = 12;

interface Placing {
  /** The words, or the bar, that the box is for. */
  readonly near: Range | Element;
  readonly side: "above" | "below";
}

function measure(near: Range | Element): DOMRect {
  const rect = near.getBoundingClientRect();
  if (near instanceof Element || rect.height > 0) return rect;
  return near.startContainer instanceof Element ? measure(near.startContainer) : rect;
}

function clamp(value: number, from: number, to: number): number {
  return Math.max(from, Math.min(value, to));
}

/** Puts a box above or below words on a page that scrolls, always in the part that is in view. */
function placeNearText(box: HTMLElement, { near, side }: Placing): void {
  const page = box.offsetParent;
  if (!(page instanceof HTMLElement)) return;
  if (side === "below") {
    box.style.maxHeight = `${String(Math.max(120, page.clientHeight - 16))}px`;
  }
  const pageRect = page.getBoundingClientRect();
  const words = measure(near);
  const width = box.offsetWidth;
  const height = box.offsetHeight;
  const top = page.scrollTop + 4;
  const bottom = page.scrollTop + page.clientHeight - height - 8;
  const above = words.top - pageRect.top + page.scrollTop - height - 8;
  const below = words.bottom - pageRect.top + page.scrollTop + 6;
  const isAbove = side === "above" ? above >= top : below > bottom && above >= top;
  const middle = words.left - pageRect.left + words.width / 2 - width / 2;
  const left = side === "above" ? middle : words.left - pageRect.left - 10;
  const maxLeft = Math.max(EDGE_GAP, page.clientWidth - width - EDGE_GAP);
  box.style.top = `${String(clamp(isAbove ? above : below, top, Math.max(top, bottom)))}px`;
  box.style.left = `${String(clamp(left, EDGE_GAP, maxLeft))}px`;
}

/** Places a box near text and keeps it inside the pane as the window or pane resizes. */
export function watchNearText(box: HTMLElement, placing: Placing): () => void {
  const update = () => placeNearText(box, placing);
  update();
  const observer = new ResizeObserver(update);
  if (box.offsetParent instanceof HTMLElement) observer.observe(box.offsetParent);
  observer.observe(box);
  window.addEventListener("resize", update);
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", update);
  };
}
