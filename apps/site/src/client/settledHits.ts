import { all, one } from "./page.ts";

type SettledIn = "window" | "list";

const settled = new Set<string>();

/** Marks a message as settled in the search results, where it stays findable. */
export function markSettled(where: SettledIn, name: string, isSettled: boolean): void {
  if (isSettled) {
    settled.add(`${where} ${name}`);
  } else {
    settled.delete(`${where} ${name}`);
  }
  const isSettledAnywhere = settled.has(`window ${name}`) || settled.has(`list ${name}`);
  for (const hit of all(".hit")) {
    const isRecent = one("time", hit).textContent.endsWith("day");
    if (isRecent && one("b", hit).textContent === name) {
      hit.classList.toggle("is-settled", isSettledAnywhere);
    }
  }
}
