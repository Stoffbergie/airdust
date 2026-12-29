import type { AppId, PersonId } from "../data/people.ts";
import { fadeWhenScrolled, onSend, startConversation } from "./conversation.ts";
import { all, announce, moveByKey, one, textBox } from "./page.ts";

interface ChatPartner {
  readonly app: AppId;
  readonly person: PersonId;
  readonly answers: ReadonlyArray<string>;
}

const PARTNERS: ReadonlyArray<ChatPartner> = [
  {
    app: "teams",
    person: "thabo",
    answers: ["It says thank you.", "It printed a heart.", "We’re leaving it alone now. Bye."],
  },
  {
    app: "slack",
    person: "sanne",
    answers: [
      "The cat came back. Good sign.",
      "It’s live. Don’t look down.",
      "The cat wants credit. Good night.",
    ],
  },
  {
    app: "whatsapp",
    person: "lena",
    answers: [
      "He says it was the wind.",
      "It’s in the neighbour’s tree now.",
      "The neighbour wants a turn. Bye!",
    ],
  },
  {
    app: "mail",
    person: "annelie",
    answers: [
      "Friday at ten, then. Fish included.",
      "The fish has accepted.",
      "See you Friday. So will the fish.",
    ],
  },
];

/** Makes the four chats work, each with its own answers and its own unsent words. */
export function startChats(): void {
  const box = textBox("#write input");
  const tabs = all("[data-chat]");
  const logs = all("[data-log]");
  const names = all("[data-with]");
  const drafts = new Map<string, string>();
  const writeTo = new Map(
    PARTNERS.map(({ app, person, answers }) => [
      app as string,
      startConversation({
        log: one(`[data-log=${app}]`),
        person,
        answers,
        onAnswer: (answer, name) => {
          announce(`${name}: ${answer}`);
        },
      }),
    ]),
  );
  let opened = "teams";

  const open = (tab: HTMLElement) => {
    drafts.set(opened, box.value);
    opened = tab.dataset.chat ?? opened;
    box.value = drafts.get(opened) ?? "";
    for (const other of tabs) {
      other.setAttribute("aria-selected", String(other === tab));
      other.tabIndex = other === tab ? 0 : -1;
    }
    for (const name of names) {
      name.hidden = name.dataset.with !== opened;
    }
    for (const log of logs) {
      log.hidden = log.dataset.log !== opened;
      log.scrollTop = log.scrollHeight;
    }
  };

  for (const log of logs) {
    fadeWhenScrolled(log);
  }
  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      open(tab);
    });
    tab.addEventListener("keydown", (event) => {
      const next = moveByKey(event, tab, tabs);
      if (next !== undefined) {
        open(next);
      }
    });
  }
  onSend(one("#write"), box, (text) => writeTo.get(opened)?.(text));
}
