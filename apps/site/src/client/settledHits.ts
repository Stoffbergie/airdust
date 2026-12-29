import { all, one } from "./page.ts";

/** Marks a message as settled in the search results, where it stays findable. */
export function markSettled(name: string, isSettled: boolean): void {
  for (const hit of all(".hit")) {
    const isRecent = one("time", hit).textContent.endsWith("day");
    if (isRecent && one("b", hit).textContent === name) {
      hit.classList.toggle("is-settled", isSettled);
    }
  }
}
