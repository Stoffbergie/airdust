import { all, announce, isPressed, one, press } from "./page.ts";
import { preview } from "./windowMails.ts";
import { settleMail } from "./windowSettle.ts";

const INES_ANSWERS_AFTER_MS = 1500;
const INES_AGREES = "Ines says 12:00 is perfect";

const CHOICE_LINES: ReadonlyMap<string, string> = new Map([
  ["going", "Going, and so is the dentist"],
  ["maybe", "You said maybe"],
  ["later", "You suggested 12:00"],
  ["done", "Done"],
  ["tomorrow", "Back tomorrow"],
]);

let inesWait = 0;
let hasAgreed = false;

const AGREED_LINES: ReadonlyMap<string, string> = new Map([
  ["going", "You’re going at 12:00"],
  ["later", INES_AGREES],
]);

function lineFor(choice: string): string {
  const agreed = hasAgreed ? AGREED_LINES.get(choice) : undefined;
  return agreed ?? CHOICE_LINES.get(choice) ?? "";
}

function answerInvite(read: HTMLElement, at: number, choice: string): void {
  if (hasAgreed) {
    return;
  }
  const isLater = choice === "later";
  const note = one(".when span", read);
  window.clearTimeout(inesWait);
  one(".mini .a", read).classList.toggle("later", isLater);
  one(".when b", read).textContent = isLater ? "Today, 12:00 to 12:45" : "Today, 10:30 to 11:15";
  note.textContent = isLater
    ? "Waiting for Ines."
    : "Ines Carvalho invited you. The dentist is at 11:00.";
  if (!isLater) {
    return;
  }
  inesWait = window.setTimeout(() => {
    hasAgreed = true;
    note.textContent = `${INES_AGREES}. So does the dentist.`;
    preview(at, INES_AGREES);
    announce(INES_AGREES);
  }, INES_ANSWERS_AFTER_MS);
}

function choose(read: HTMLElement, button: HTMLElement): void {
  const at = Number(read.dataset.read);
  const choice = button.dataset.choice ?? "";
  const line = lineFor(choice);
  if (isPressed(button)) {
    return;
  }
  press(all("[data-choice]", read), button);
  preview(at, line);
  if (choice === "done" || choice === "tomorrow") {
    settleMail(at, line);
    return;
  }
  announce(line);
  answerInvite(read, at, choice);
}

/** Makes the buttons on the invitation and the reminder work. */
export function startWindowChoices(): void {
  for (const read of all("[data-read]")) {
    for (const button of all("[data-choice]", read)) {
      button.addEventListener("click", () => {
        choose(read, button);
      });
    }
  }
}
