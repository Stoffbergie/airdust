import { all, focusQuietly, one } from "./page.ts";

/** Opens an answer when the address points at it. */
function openLinkedAnswer(hash: string): void {
  const answer = hash === "" ? null : document.querySelector(`details${hash}`);
  if (answer instanceof HTMLDetailsElement) {
    answer.open = true;
  }
}

export function startQuestions(): void {
  const more = one("#rest-button");
  more.addEventListener("click", () => {
    one("#rest").hidden = false;
    more.hidden = true;
    focusQuietly(one("#rest summary"));
  });
  for (const link of all("a[href^='#']")) {
    link.addEventListener("click", () => {
      openLinkedAnswer(link.getAttribute("href") ?? "");
    });
  }
  if (/^#[a-z]+$/.test(location.hash)) {
    openLinkedAnswer(location.hash);
  }
}
