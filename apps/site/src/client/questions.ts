import { all, focusQuietly, one } from "./page.ts";

function showAllQuestions(): void {
  one("#rest").hidden = false;
  one("#rest-button").hidden = true;
}

/** Opens an answer when the address points at it. */
function openLinkedAnswer(): void {
  const answer = document.querySelector(":target");
  if (!(answer instanceof HTMLDetailsElement)) {
    return;
  }
  answer.open = true;
  if (one("#rest").hidden && one("#rest").contains(answer)) {
    showAllQuestions();
    answer.scrollIntoView();
  }
}

export function startQuestions(): void {
  one("#rest-button").addEventListener("click", () => {
    showAllQuestions();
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
