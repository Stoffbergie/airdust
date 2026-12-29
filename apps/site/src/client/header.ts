import { one } from "./page.ts";

const SMALLEST_MOVE = 6;

/** Brings the header back when someone scrolls up. */
export function startHeader(): void {
  const header = one(".head");
  let lastY = scrollY;
  addEventListener(
    "scroll",
    () => {
      const isPastHero = scrollY > innerHeight;
      if (isPastHero && Math.abs(scrollY - lastY) < SMALLEST_MOVE) {
        return;
      }
      header.classList.toggle("floating", isPastHero);
      const isInUse = header.querySelector(":focus-visible") !== null;
      header.classList.toggle("shown", isPastHero && (scrollY < lastY || isInUse));
      lastY = scrollY;
    },
    { passive: true },
  );
}
