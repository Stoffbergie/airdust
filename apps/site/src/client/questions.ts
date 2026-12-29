import { all, focusQuietly, one } from "./page.ts";

/** Opens an answer when the address points at it. */
function openLinkedAnswer(): void {
  const answer = document.getElementById(location.hash.slice(1));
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
  for (const link of all("a[href='#privacy'], a[href='#access']")) {
    link.addEventListener("click", () => {
      window.setTimeout(openLinkedAnswer);
    });
  }
  addEventListener("hashchange", openLinkedAnswer);
  openLinkedAnswer();
}
