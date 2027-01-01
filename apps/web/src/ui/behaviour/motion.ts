/** How things move that make way for something else, or come in their place. */
export const MOVE_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

export function isMotionReduced(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
