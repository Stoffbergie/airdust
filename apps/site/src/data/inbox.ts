import type { AppId, PersonId, SpokenLine } from "./people.ts";

export type InboxDay = "Today" | "Yesterday";
export type InboxKind = "mail" | "chats" | "calendar" | "reminders";

export interface InboxEntry {
  readonly kind: InboxKind;
  readonly app: AppId;
  readonly person?: PersonId;
  readonly day: InboxDay;
  readonly time: string;
  readonly name: string;
  readonly line: string;
  readonly isClash?: boolean;
  readonly heading: string;
  readonly lines?: ReadonlyArray<SpokenLine>;
  readonly extra?: "slide" | "invite" | "reminder" | "ticket";
  /** The line search shows, when it differs from the one in the list. */
  readonly foundLine?: string;
  readonly foundMore: string;
}

export const INBOX: ReadonlyArray<InboxEntry> = [
  {
    kind: "mail",
    app: "mail",
    person: "annelie",
    day: "Today",
    time: "09:42",
    name: "Annelie Kruger",
    line: "Numbers for Thursday",
    heading: "Numbers for Thursday",
    lines: [
      { who: "you", text: "Could you add November before Thursday?", when: "Mon 16:20" },
      {
        who: "annelie",
        text: "Done. November is in, and slide six finally makes sense. Have a look before the meeting?",
        when: "09:42",
      },
    ],
    extra: "slide",
    foundLine: "Numbers for Thursday, with a PDF",
    foundMore: "Done. November is in, and slide six finally makes sense.",
  },
  {
    kind: "chats",
    app: "teams",
    person: "thabo",
    day: "Today",
    time: "09:39",
    name: "Thabo Mokoena",
    line: "Want to try it before the call?",
    heading: "Thabo Mokoena",
    lines: [
      { who: "thabo", text: "Morning. The new version finally works.", when: "09:36" },
      { who: "you", text: "Third time lucky.", when: "09:37" },
      { who: "thabo", text: "Fourth. Want to try it before the call?", when: "09:39" },
    ],
    foundMore: "Morning. The new version finally works. Want to try it before the call?",
  },
  {
    kind: "chats",
    app: "whatsapp",
    day: "Today",
    time: "09:31",
    name: "Family",
    line: "Lena: @you, who is bringing the salad?",
    heading: "Family",
    lines: [
      { who: "lena", text: "Lunch is at one on Sunday.", when: "09:12" },
      { who: "you", text: "We’ll be there.", when: "09:20" },
      { who: "lena", text: "Good. Dad is cooking.", when: "09:24" },
      { who: "you", text: "Should we eat first?", when: "09:26" },
      { who: "lena", text: "@you, who is bringing the salad?", when: "09:31" },
    ],
    foundLine: "Who is bringing the salad?",
    foundMore: "Lunch is at one on Sunday. Who is bringing the salad?",
  },
  {
    kind: "calendar",
    app: "calendar",
    day: "Today",
    time: "09:20",
    name: "Team planning",
    line: "Clashes with the dentist",
    isClash: true,
    heading: "Team planning",
    extra: "invite",
    foundLine: "10:30, clashes with the dentist",
    foundMore: "Ines Carvalho invited you, 10:30 to 11:15. The dentist is at 11:00.",
  },
  {
    kind: "chats",
    app: "slack",
    person: "sanne",
    day: "Today",
    time: "08:52",
    name: "Sanne Hoekstra",
    line: "Only typos left. I promise.",
    heading: "Sanne Hoekstra",
    lines: [
      { who: "you", text: "How is the text looking?", when: "08:40" },
      { who: "sanne", text: "All in.", when: "08:51" },
      { who: "sanne", text: "Only typos left. I promise.", when: "08:52" },
    ],
    foundMore: "All in. Only typos left. I promise.",
  },
  {
    kind: "reminders",
    app: "reminders",
    day: "Today",
    time: "08:00",
    name: "Buy olive oil",
    line: "The good one",
    heading: "Buy olive oil",
    extra: "reminder",
    foundMore: "The good one. Not the other one.",
  },
  {
    kind: "mail",
    app: "mail",
    person: "daniel",
    day: "Yesterday",
    time: "17:00",
    name: "Daniel Kessler",
    line: "The contract, signed",
    heading: "The contract, signed",
    lines: [
      {
        who: "daniel",
        text: "Signed, sealed, scanned upside down. Good luck.",
        when: "Mon 17:00",
      },
    ],
    foundMore: "Signed, sealed, scanned upside down. Good luck.",
  },
  {
    kind: "chats",
    app: "slack",
    day: "Yesterday",
    time: "15:12",
    name: "Design team",
    line: "Sanne: @you, blue it is.",
    heading: "Design team",
    lines: [
      { who: "you", text: "Blue or green?", when: "Mon 14:55" },
      { who: "sanne", text: "Yes.", when: "Mon 15:02" },
      { who: "sanne", text: "@you, blue it is.", when: "Mon 15:12" },
    ],
    foundMore: "Blue or green? Yes. Blue it is.",
  },
  {
    kind: "mail",
    app: "mail",
    day: "Yesterday",
    time: "11:30",
    name: "Train tickets",
    line: "Thursday, 07:40, seat by the window",
    heading: "Train tickets",
    extra: "ticket",
    foundMore:
      "Thursday, 07:40. Coach 4, seat 21, by the window. Bring a jumper, coach 4 is always cold.",
  },
];

export interface SettleEntry {
  readonly app: AppId;
  readonly person?: PersonId;
  readonly name: string;
  readonly line: string;
}

export const SETTLE_LIST: ReadonlyArray<SettleEntry> = [
  {
    app: "teams",
    person: "thabo",
    name: "Thabo Mokoena",
    line: "Want to try it before the call?",
  },
  { app: "mail", person: "annelie", name: "Annelie Kruger", line: "November is in" },
  { app: "whatsapp", name: "Family", line: "Who is bringing the salad?" },
  { app: "mail", person: "daniel", name: "Daniel Kessler", line: "The contract, signed" },
  { app: "slack", person: "sanne", name: "Sanne Hoekstra", line: "Only typos left. I promise." },
];
