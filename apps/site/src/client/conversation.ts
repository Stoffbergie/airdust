import { PEOPLE, type PersonId } from "../data/people.ts";
import { all, one } from "./page.ts";

const THINKS_FOR_MS = 700;
const TYPES_FOR_MS = 1000;

export interface Conversation {
  readonly log: HTMLElement;
  readonly person: PersonId;
  readonly answers: ReadonlyArray<string>;
  readonly onAnswer: (answer: string, name: string) => void;
}

/** Goes to the newest message. A log that is hidden goes there when it is shown. */
function scrollToEnd(log: HTMLElement): void {
  if (log.clientHeight === 0) {
    log.dataset.goesToEnd = "yes";
  }
  log.scrollTop = log.scrollHeight;
}

/** Goes to the message that came in while the log was hidden, once. */
export function catchUp(log: HTMLElement): void {
  if (log.dataset.goesToEnd !== undefined && log.clientHeight > 0) {
    delete log.dataset.goesToEnd;
    log.scrollTop = log.scrollHeight;
  }
}

/** Shows one face and name above messages that follow each other. */
function groupMessages(log: HTMLElement): void {
  let before: string | undefined;
  for (const message of all(".msg", log)) {
    message.classList.toggle("same", message.dataset.who === before);
    before = message.dataset.who;
  }
}

function typingDots(): HTMLElement {
  const dots = document.createElement("span");
  dots.className = "typing";
  dots.append(...Array.from({ length: 3 }, () => document.createElement("i")));
  return dots;
}

function addMessage(log: HTMLElement, person: PersonId, content: string | HTMLElement): void {
  const message = document.createElement("div");
  message.className = "msg new";
  message.dataset.who = person;
  const face = document.createElement("span");
  face.className = "face";
  face.append(one(`img[data-face=${person}]`).cloneNode());
  const words = document.createElement("div");
  const name = document.createElement("b");
  name.textContent = PEOPLE[person];
  words.append(name, content);
  message.append(face, words);
  log.append(message);
  groupMessages(log);
  scrollToEnd(log);
}

function showSeen(log: HTMLElement): void {
  const seen = document.createElement("p");
  seen.className = "seen";
  seen.textContent = "Seen";
  log.append(seen);
  scrollToEnd(log);
}

/** Returns a way to write to someone, who types for a moment and answers until out of answers. */
export function startConversation({
  log,
  person,
  answers,
  onAnswer,
}: Conversation): (text: string) => void {
  const left = [...answers];
  let waiting = 0;

  const finishAnswer = (answer: string) => {
    left.shift();
    one(".typing", log).replaceWith(answer);
    scrollToEnd(log);
    onAnswer(answer, PEOPLE[person]);
  };

  return (text) => {
    window.clearTimeout(waiting);
    log.querySelector(".msg:has(.typing)")?.remove();
    log.querySelector(".seen")?.remove();
    addMessage(log, "you", text);
    const [answer] = left;
    if (answer === undefined) {
      waiting = window.setTimeout(showSeen, THINKS_FOR_MS, log);
      return;
    }
    waiting = window.setTimeout(() => {
      addMessage(log, person, typingDots());
      waiting = window.setTimeout(finishAnswer, TYPES_FOR_MS, answer);
    }, THINKS_FOR_MS);
  };
}

/** Sends what is in the box when the form is submitted, and keeps empty messages back. */
export function onSend(
  form: HTMLElement,
  box: HTMLInputElement,
  send: (text: string) => void,
): void {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = box.value.trim();
    if (text === "") {
      box.focus();
      return;
    }
    box.value = "";
    send(text);
  });
}

/** Fades the top of a log once there is something above it. */
export function fadeWhenScrolled(log: HTMLElement): void {
  log.addEventListener(
    "scroll",
    () => {
      log.classList.toggle("scrolled", log.scrollTop > 4);
    },
    { passive: true },
  );
}
