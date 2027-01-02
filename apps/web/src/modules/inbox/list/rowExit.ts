import { changeLook, makeLook, removeFromLayer } from "./rowLook.ts";
import { slideAlong } from "./slide.ts";

const EXIT = { duration: 200, easing: "ease-out", fill: "forwards" } as const;
const WAY_OUT = { opacity: 0, translate: "-28px 0" } as const;

/** Has a copy of a row go off to the left and fade, from wherever it is, and then removes it. */
export function exitSideways(root: HTMLElement, id: string): void {
  root.dataset["exit"] = id;
  void root.animate([{ opacity: 1, translate: "0 0" }, WAY_OUT], EXIT).finished.then(() => {
    removeFromLayer(root);
  });
}

/** Removes the copies on their way out of rows that are back in the list. */
export function endExits(layer: HTMLElement, isBack: (id: string) => boolean): void {
  for (const root of layer.querySelectorAll<HTMLElement>("[data-exit]")) {
    if (isBack(root.dataset["exit"] ?? "")) removeFromLayer(root);
  }
}

interface LeavingRow {
  readonly id: string;
  /** The row as it was, which is not in the list any more. */
  readonly row: HTMLElement;
  /** Where it was, in pixels from the top of the list. */
  readonly top: number;
  /** Whether its buttons were showing, in the place of its time. */
  readonly hasButtons: boolean;
}

/** Shows a row that left the list on its way out, in the layer over the list. */
export function showExit(layer: HTMLElement, { id, row, top, hasButtons }: LeavingRow): void {
  const root = document.createElement("div");
  root.className = "absolute inset-x-0";
  root.style.top = `${String(top)}px`;
  const left = makeLook(row);
  left.classList.add("rounded-[8px]", "bg-surface-selected");
  slideAlong(root, row);
  root.append(left);
  layer.append(root);
  const { duration } = EXIT;
  changeLook({ root, left, look: undefined, now: undefined, hasButtons, duration });
  exitSideways(root, id);
}
