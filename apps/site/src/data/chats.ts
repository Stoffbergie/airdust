import type { AppId, PersonId, SpokenLine } from "./people.ts";

export interface ChatDemo {
  readonly app: AppId;
  readonly appName: string;
  readonly title: string;
  readonly person?: PersonId;
  readonly lines: ReadonlyArray<SpokenLine>;
}

export const CHATS: ReadonlyArray<ChatDemo> = [
  {
    app: "teams",
    appName: "Teams",
    title: "Thabo Mokoena",
    person: "thabo",
    lines: [
      { who: "thabo", text: "The printer is blinking again." },
      { who: "you", text: "Did you turn it off and on?" },
      { who: "thabo", text: "It turned me off and on." },
      { who: "thabo", text: "Now it’s asking for you by name." },
    ],
  },
  {
    app: "slack",
    appName: "Slack",
    title: "Sanne Hoekstra",
    person: "sanne",
    lines: [
      { who: "sanne", text: "I read the new headline to the cat." },
      { who: "you", text: "And?" },
      { who: "sanne", text: "The cat left the room." },
      { who: "sanne", text: "Second try is up. Have a look?" },
    ],
  },
  {
    app: "whatsapp",
    appName: "WhatsApp",
    title: "Family",
    lines: [
      { who: "lena", text: "Dad found the drone." },
      { who: "you", text: "The one we hid?" },
      { who: "lena", text: "The one we hid." },
      { who: "lena", text: "It’s on the roof now. Please call." },
    ],
  },
  {
    app: "mail",
    appName: "Mail",
    title: "Annelie Kruger",
    person: "annelie",
    lines: [
      { who: "annelie", text: "Friday is on. I booked the quiet room." },
      { who: "you", text: "We have a quiet room?" },
      { who: "annelie", text: "We did. Then I told everyone." },
      { who: "annelie", text: "Shall we take the one with the fish?" },
    ],
  },
];
