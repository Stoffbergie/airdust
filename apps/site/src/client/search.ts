import { all, announce, focusQuietly, isStill, one, textBox, whenSeen } from "./page.ts";
import { holdsWord, simplify, wordsToFind } from "./searchWords.ts";

const MOST_HITS = 6;
const MOST_HITS_ON_PHONE = 3;
const TYPES_EVERY_MS = 45;
const SMALL_SCREEN = matchMedia("(max-width: 599px)");

interface Hit {
  readonly row: HTMLElement;
  readonly line: HTMLElement;
  readonly date: HTMLElement;
  readonly name: string;
  readonly firstLine: string;
  readonly sentences: ReadonlyArray<string>;
  readonly known: string;
}

type Holds = (text: string) => boolean;

function readHit(row: HTMLElement): Hit {
  const line = one("em", row);
  const date = one("time", row);
  const name = one("b", row).textContent;
  const more = one(".more", row).textContent;
  return {
    row,
    line,
    date,
    name,
    firstLine: line.textContent,
    sentences: more.split(/(?<=[.?!])\s+/),
    known: simplify([row.dataset.k, name, line.textContent, more, date.textContent].join(" ")),
  };
}

const hits = all(".hit").map(readHit);

/** Splits text into words and lights up the ones that were searched for. */
function lightUp(text: string, holds: Holds): ReadonlyArray<string | HTMLElement> {
  return text.split(/(\s+)/).map((part) => {
    if (part.trim() === "" || !holds(part)) {
      return part;
    }
    const lit = document.createElement("mark");
    lit.textContent = part;
    return lit;
  });
}

/** Shows the line of the message that holds the word, with the word lit up. */
function showWhy(hit: Hit, holds: Holds): void {
  const found = [hit.firstLine, ...hit.sentences].find(holds);
  const shown = holds(hit.name) ? hit.firstLine : (found ?? hit.firstLine);
  hit.line.replaceChildren(...lightUp(shown, holds));
  hit.date.replaceChildren(...lightUp(hit.date.textContent, holds));
}

function search(typed: string): void {
  const words = wordsToFind(typed);
  const fits = (isForgiving: boolean) =>
    hits.filter(({ known }) => words.every((word) => holdsWord(known, word, isForgiving)));
  const exact = fits(false);
  const isForgiving = exact.length === 0;
  const found = isForgiving ? fits(true) : exact;
  const isShortList = words.length === 0 && SMALL_SCREEN.matches;
  const shown = new Set(found.slice(0, isShortList ? MOST_HITS_ON_PHONE : MOST_HITS));
  const holds: Holds = (text) => words.some((word) => holdsWord(simplify(text), word, isForgiving));
  for (const hit of hits) {
    hit.row.hidden = !shown.has(hit);
    hit.row.setAttribute("aria-expanded", "false");
    if (shown.has(hit)) {
      showWhy(hit, holds);
    }
  }
  one("#none").hidden = found.length > 0;
  one("#wipe").hidden = typed === "";
  one("#hits").classList.toggle("one", found.length === 1);
}

function searchAloud(typed: string): void {
  search(typed);
  const count = hits.filter(({ row }) => !row.hidden).length;
  announce(count === 1 ? "1 result" : `${count} results`);
}

function openHit(chosen: HTMLElement): void {
  const isOpening = chosen.getAttribute("aria-expanded") !== "true";
  for (const { row } of hits) {
    row.setAttribute("aria-expanded", String(isOpening && row === chosen));
  }
}

/** Lets results open, and lets the panel grow and shrink with them. */
function startHits(): void {
  for (const { row } of hits) {
    row.addEventListener("click", () => {
      openHit(row);
    });
  }
  new ResizeObserver(([entry]) => {
    one("#fit").style.height = `${entry?.contentRect.height ?? 0}px`;
  }).observe(one("#found"));
}

/** Shows more or fewer results when the window gets wider or narrower. */
function startListLength(box: HTMLInputElement): void {
  SMALL_SCREEN.addEventListener("change", () => {
    if (wordsToFind(box.value).length > 0) {
      return;
    }
    const opened = hits.find(({ row }) => row.getAttribute("aria-expanded") === "true");
    search(box.value);
    opened?.row.setAttribute("aria-expanded", String(!opened.row.hidden));
  });
}

/** The words the page types by itself, until someone takes over. */
class TypedExample {
  readonly #box: HTMLInputElement;
  #words: string;
  #timer = 0;

  constructor(box: HTMLInputElement) {
    this.#box = box;
    this.#words = box.value;
  }

  type(words: string): void {
    this.stop();
    this.#words = words;
    if (isStill()) {
      this.#box.value = words;
      searchAloud(words);
      return;
    }
    let length = 0;
    this.#timer = window.setInterval(() => {
      length += 1;
      this.#box.value = words.slice(0, length);
      if (length >= words.length) {
        window.clearInterval(this.#timer);
        searchAloud(words);
      }
    }, TYPES_EVERY_MS);
  }

  /** Stops typing and returns the example, or nothing when someone already took over. */
  stop(): string {
    window.clearInterval(this.#timer);
    const words = this.#words;
    this.#words = "";
    return words;
  }
}

export function startSearch(): void {
  const box = textBox("#find");
  const example = new TypedExample(box);
  let isTouched = false;
  let hasChosen = false;

  const takeOver = () => {
    isTouched = true;
    const words = example.stop();
    if (words === "") {
      return;
    }
    const kept = hasChosen ? words : "";
    if (box.value !== kept) {
      box.value = kept;
      searchAloud(kept);
    }
  };
  const wipe = () => {
    isTouched = true;
    example.stop();
    box.value = "";
    searchAloud("");
    focusQuietly(box);
  };

  box.addEventListener("focus", takeOver);
  box.addEventListener("click", takeOver);
  box.addEventListener("input", () => {
    example.stop();
    searchAloud(box.value);
  });
  box.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      wipe();
    }
  });
  one("#wipe").addEventListener("click", wipe);
  one(".ask-big").addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("button, input") === null) {
      focusQuietly(box);
    }
  });
  for (const chip of all("[data-say]")) {
    chip.addEventListener("click", () => {
      isTouched = true;
      hasChosen = true;
      example.type(chip.dataset.say ?? "");
    });
  }
  startHits();
  startListLength(box);
  search(box.value);
  whenSeen(box, 0.9, () => {
    if (!isTouched) {
      example.type(box.value);
    }
  });
}
