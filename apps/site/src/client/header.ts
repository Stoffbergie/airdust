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
      header.classList.toggle("shown", isPastHero && scrollY < lastY);
      lastY = scrollY;
    },
    { passive: true },
  );
}
