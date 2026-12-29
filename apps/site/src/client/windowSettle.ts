import { blowAway } from "./dustFlight.ts";
import { all, announce, DOUBLE_CLICK_MS, focusQuietly, one } from "./page.ts";
import { markSettled } from "./settledHits.ts";
import {
  chooseMail,
  closeMail,
  firstShown,
  isLight,
  mailAt,
  mailsOfChosenKind,
  nameOf,
  preview,
  readAt,
  showMails,
  showsOnePart,
} from "./windowMails.ts";

const UNDO_STAYS_MS = 7000;

interface SettledStep {
  readonly at: number;
  readonly words: string;
}

const undoWords = document.createElement("span");
const undoButton = document.createElement("button");
const undoRow = document.createElement("div");
let steps: Array<SettledStep> = [];
let undoWait = 0;

/** Takes the undo row away and forgets what could be undone. */
export function endUndo(): void {
  undoRow.remove();
  steps = [];
}

function waitToEndUndo(): void {
  window.clearTimeout(undoWait);
  undoWait = window.setTimeout(() => {
    if (!undoRow.contains(document.activeElement)) {
      endUndo();
    }
  }, UNDO_STAYS_MS);
}

function showUndo({ at, words }: SettledStep): void {
  undoWords.textContent = words;
  mailAt(at).before(undoRow);
  waitToEndUndo();
}

function putBack(mail: HTMLElement): void {
  mail.classList.remove("settled");
  markSettled("window", nameOf(mail), false);
  if (mail.dataset.kind === "reminders") {
    const at = Number(mail.dataset.open);
    preview(at, "The good one");
    for (const choice of all("[data-choice]", readAt(at))) {
      choice.setAttribute("aria-pressed", "false");
    }
  }
}

/** Brings a settled message back because its writer wrote again. */
export function returnMail(at: number): void {
  const mail = mailAt(at);
  if (!mail.classList.contains("settled")) {
    return;
  }
  const wasEmpty = firstShown() === undefined;
  const { activeElement } = document;
  const losesFocus = undoRow.contains(activeElement) || activeElement === one("#refill");
  putBack(mail);
  steps = steps.filter((step) => step.at !== at);
  const last = steps.at(-1);
  if (last === undefined) {
    endUndo();
  } else if (undoRow.isConnected) {
    showUndo(last);
  }
  showMails();
  if (wasEmpty) {
    chooseMail(mail);
  }
  if (losesFocus && !mail.hidden) {
    focusQuietly(mail);
  }
}

function undoLast(): void {
  const step = steps.pop();
  if (step === undefined) {
    return;
  }
  const mail = mailAt(step.at);
  putBack(mail);
  showMails();
  chooseMail(mail);
  announce("Back in the inbox");
  const before = steps.at(-1);
  if (before === undefined) {
    endUndo();
    focusQuietly(mail);
    return;
  }
  showUndo(before);
  focusQuietly(undoButton);
}

/** Settles a message: it turns to dust, leaves the list, and can be brought back. */
export function settleMail(at: number, words = "Settled"): void {
  const mail = mailAt(at);
  const isOnePart = showsOnePart();
  blowAway(isOnePart ? one("header", readAt(at)) : mail, isLight() ? "#141414" : "#fff");
  mail.classList.add("settled");
  markSettled("window", nameOf(mail), true);
  const step = { at, words };
  steps.push(step);
  showUndo(step);
  showMails();
  announce(words);
  const next = firstShown(at);
  if (next === undefined) {
    focusQuietly(one("#refill"));
    return;
  }
  chooseMail(next);
  closeMail();
  focusQuietly(next);
}

function refill(): void {
  endUndo();
  for (const mail of mailsOfChosenKind()) {
    putBack(mail);
  }
  showMails();
  const first = firstShown();
  if (first === undefined) {
    return;
  }
  chooseMail(first);
  focusQuietly(first);
}

export function startWindowSettle(): void {
  undoRow.className = "undo";
  undoButton.type = "button";
  undoButton.textContent = "Undo";
  undoButton.addEventListener("click", undoLast);
  undoButton.addEventListener("blur", waitToEndUndo);
  undoRow.append(undoWords, undoButton);
  one("#refill").addEventListener("click", refill);

  let settledAt = Number.NEGATIVE_INFINITY;
  for (const button of all("[data-settle]")) {
    button.addEventListener("click", (event) => {
      if (event.detail > 1 && performance.now() - settledAt < DOUBLE_CLICK_MS) {
        return;
      }
      settledAt = performance.now();
      settleMail(Number(button.dataset.settle));
    });
  }
}
