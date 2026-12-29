import { catchUp } from "./conversation.ts";
import { all, focusQuietly, isPressed, moveByKey, one, press, textBox } from "./page.ts";

/** Below this width the list of filters makes room, so only the inbox can be shown. */
const WITHOUT_RAIL = "(max-width: 1180px)";

export const mails = all("[data-open]");
const reads = all("[data-read]");
const filters = all("[data-only]");
const dayTitles = all(".mails h4");
const app = one("#app");
const back = one("#back");
const box = textBox("#fake input");
const drafts = new Map<HTMLElement, string>();

export function mailAt(at: number): HTMLElement {
  const mail = mails[at];
  if (mail === undefined) {
    throw new Error(`The window has no message ${at}`);
  }
  return mail;
}

export function readAt(at: number): HTMLElement {
  return one(`[data-read="${at}"]`);
}

export function openedAt(): number {
  return mails.findIndex((mail) => mail.hasAttribute("aria-current"));
}

export function nameOf(mail: HTMLElement): string {
  return one("b", mail).textContent;
}

function isSettled(mail: HTMLElement): boolean {
  return mail.classList.contains("settled");
}

/** On a small screen the list and the message take turns. */
export function showsOnePart(): boolean {
  return getComputedStyle(back).display !== "none";
}

export function isLight(): boolean {
  return one(".stage").classList.contains("light");
}

function chosenKind(): string {
  return filters.find(isPressed)?.dataset.only ?? "inbox";
}

function isOfKind(mail: HTMLElement, kind: string | undefined): boolean {
  return kind === "inbox" || mail.dataset.kind === kind;
}

export function mailsOfChosenKind(): ReadonlyArray<HTMLElement> {
  const kind = chosenKind();
  return mails.filter((mail) => isOfKind(mail, kind));
}

export function firstShown(from = 0): HTMLElement | undefined {
  return mails.slice(from).find((mail) => !mail.hidden) ?? mails.find((mail) => !mail.hidden);
}

export function preview(at: number, words: string): void {
  const line = one("span:not(.face)", mailAt(at));
  line.replaceChildren(one("b", line), words);
}

export function closeMail(): void {
  app.classList.remove("open");
}

/** Puts a message in the reader. On a small screen the list stays in front of it. */
export function chooseMail(mail: HTMLElement): void {
  const before = mails[openedAt()];
  if (before !== undefined) {
    drafts.set(before, box.value);
    before.removeAttribute("aria-current");
  }
  mail.setAttribute("aria-current", "true");
  box.value = drafts.get(mail) ?? "";
  for (const read of reads) {
    read.hidden = read.dataset.read !== mail.dataset.open;
  }
  catchUp(one(".talk", readAt(Number(mail.dataset.open))));
}

function openMail(mail: HTMLElement): void {
  chooseMail(mail);
  app.classList.add("open");
  catchUp(one("article:not([hidden]) .talk", app));
  if (showsOnePart()) {
    focusQuietly(back);
  }
}

/** Shows the messages that are open and fit the chosen part of the app. */
export function showMails(): void {
  const kind = chosenKind();
  const open = mails.filter((mail) => !isSettled(mail));
  for (const mail of mails) {
    mail.hidden = isSettled(mail) || !isOfKind(mail, kind);
  }
  for (const title of dayTitles) {
    const hasMail = open.some((mail) => mail.dataset.day === title.dataset.day);
    title.hidden = kind !== "inbox" || !hasMail;
  }
  for (const filter of filters) {
    const count = open.filter((mail) => isOfKind(mail, filter.dataset.only)).length;
    one("small", filter).textContent = count === 0 ? "" : String(count);
  }
  const isEmpty = firstShown() === undefined;
  one("#empty").hidden = !isEmpty;
  app.classList.toggle("cleared", isEmpty);
  if (isEmpty) {
    closeMail();
  }
}

function chooseFilter(filter: HTMLElement): void {
  press(filters, filter);
  showMails();
  one(".mails h3").textContent = one("span", filter).textContent;
  const first = firstShown();
  if (first !== undefined) {
    chooseMail(first);
  }
}

function chooseLook(looks: ReadonlyArray<HTMLElement>, look: HTMLElement): void {
  press(looks, look);
  one(".stage").classList.toggle("light", look.dataset.look === "light");
}

export function startWindowMails(onFilter: () => void): void {
  for (const mail of mails) {
    mail.addEventListener("click", () => {
      openMail(mail);
    });
    mail.addEventListener("keydown", (event) => {
      moveByKey(
        event,
        mail,
        mails.filter((other) => !other.hidden),
      );
    });
  }
  back.addEventListener("click", () => {
    closeMail();
    focusQuietly(mailAt(openedAt()));
  });
  for (const filter of filters) {
    filter.addEventListener("click", () => {
      onFilter();
      chooseFilter(filter);
    });
  }
  matchMedia(WITHOUT_RAIL).addEventListener("change", ({ matches }) => {
    const [inbox] = filters;
    if (matches && inbox !== undefined && !isPressed(inbox)) {
      chooseFilter(inbox);
    }
  });
  const looks = all("[data-look]");
  for (const look of looks) {
    look.addEventListener("click", () => {
      chooseLook(looks, look);
    });
  }
}
