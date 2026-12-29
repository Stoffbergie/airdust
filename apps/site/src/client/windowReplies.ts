import type { PersonId } from "../data/people.ts";
import { fadeWhenScrolled, onSend, startConversation } from "./conversation.ts";
import { announce, one, textBox } from "./page.ts";
import { mails, openedAt, preview, readAt } from "./windowMails.ts";
import { returnMail } from "./windowSettle.ts";

interface WindowPerson {
  readonly person: PersonId;
  readonly answers: ReadonlyArray<string>;
}

/** Who answers in the app window, by the name on the message. */
const WINDOW_PEOPLE: ReadonlyMap<string, WindowPerson> = new Map<string, WindowPerson>([
  [
    "Annelie Kruger",
    { person: "annelie", answers: ["Perfect. Coffee’s on me.", "Bring the slides. And cake."] },
  ],
  [
    "Thabo Mokoena",
    { person: "thabo", answers: ["Told you it works.", "Don’t touch the red button."] },
  ],
  ["Family", { person: "lena", answers: ["I’m telling Mum.", "She says make it a big one."] }],
  [
    "Sanne Hoekstra",
    {
      person: "sanne",
      answers: ["You’re the best. Line three was the typo.", "Now it’s line four."],
    },
  ],
  [
    "Daniel Kessler",
    { person: "daniel", answers: ["Upside down is still signed.", "My lawyer agrees."] },
  ],
  [
    "Design team",
    { person: "sanne", answers: ["Too late, it’s painted.", "Green has been told."] },
  ],
]);

function startAttachment(): void {
  const file = one("#file");
  const slide = one("#slide");
  file.addEventListener("click", () => {
    slide.hidden = !slide.hidden;
    file.setAttribute("aria-expanded", String(!slide.hidden));
    const talk = file.closest(".talk");
    if (!slide.hidden && talk !== null) {
      talk.scrollTop = talk.scrollHeight;
    }
  });
}

export function startWindowReplies(): void {
  const writeTo = mails.map((mail, at) => {
    const log = one(".talk", readAt(at));
    log.tabIndex = 0;
    fadeWhenScrolled(log);
    const known = WINDOW_PEOPLE.get(one("b", mail).textContent);
    return startConversation({
      log,
      person: known?.person ?? "you",
      answers: known?.answers ?? [],
      onAnswer: (answer, name) => {
        preview(at, answer);
        returnMail(at);
        announce(`${name}: ${answer}`);
      },
    });
  });
  onSend(one("#fake"), textBox("#fake input"), (text) => {
    const at = openedAt();
    preview(at, `You: ${text}`);
    writeTo[at]?.(text);
  });
  startAttachment();
}
