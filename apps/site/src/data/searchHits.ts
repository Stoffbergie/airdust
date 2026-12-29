import { INBOX, type InboxEntry } from "./inbox.ts";
import { type AppId, PEOPLE } from "./people.ts";

export interface SearchHit {
  readonly app: AppId;
  readonly name: string;
  readonly line: string;
  readonly more: string;
  readonly date: string;
  /** Words that find it without being shown. */
  readonly keywords: string;
}

const EXTRA_WORDS = {
  slide: "pdf pages slide six aug sep oct nov",
  invite:
    "today ines carvalho invited you the dentist is at going maybe suggest lunch with ben team planning",
  reminder: "a reminder for today done tomorrow",
  ticket: "coach seat by the window bring a jumper always cold",
} as const;

const DAY_WORDS = { Today: "tuesday today", Yesterday: "monday yesterday" } as const;

function listKeywords({ name, lines = [], extra, app, day }: InboxEntry): string {
  const said = lines.map(({ who, text }) => `${PEOPLE[who]} ${text}`).join(" ");
  const shown = extra === undefined ? "" : EXTRA_WORDS[extra];
  return `${name} ${said} ${shown} ${DAY_WORDS[day]} december ${app}`.toLowerCase();
}

const OLDER_HITS: ReadonlyArray<SearchHit> = [
  {
    app: "mail",
    name: "Invoice for the new roof",
    line: "Daniel Kessler, with a PDF",
    more: "Here is the bill for the roof. It no longer leaks. I checked, in the rain.",
    date: "12 Mar",
    keywords: "march mail",
  },
  {
    app: "whatsapp",
    name: "Family",
    line: "It’s number 14, the blue door",
    more: "It’s number 14, the blue door. If a goose opens, you have the wrong house.",
    date: "3 Aug",
    keywords: "whatsapp lena address beach house summer august",
  },
  {
    app: "teams",
    name: "Thabo Mokoena",
    line: "The wifi password is on the fridge",
    more: "The wifi password is on the fridge. No, the other fridge.",
    date: "21 May",
    keywords: "teams chat",
  },
  {
    app: "slack",
    name: "Sanne Hoekstra",
    line: "The restaurant was called Lupo",
    more: "The restaurant was called Lupo. Order the thing with the lemons.",
    date: "18 Sep",
    keywords: "slack place september dinner",
  },
  {
    app: "calendar",
    name: "Dentist",
    line: "Every six months, sadly",
    more: "8 June, 11:00 to 11:45. Every six months, sadly.",
    date: "8 Jun",
    keywords: "calendar appointment",
  },
];

const RECENT_HITS: ReadonlyArray<SearchHit> = [
  {
    app: "calendar",
    name: "Dentist",
    line: "11:00 to 11:45",
    more: "Today, 11:00 to 11:45. Floss before you go.",
    date: "Today",
    keywords: "calendar tuesday",
  },
  {
    app: "calendar",
    name: "Lunch with Ben",
    line: "13:00 to 13:45",
    more: "Today, 13:00 to 13:45. Ben is paying.",
    date: "Today",
    keywords: "calendar tuesday",
  },
  {
    app: "teams",
    name: "Thabo Mokoena",
    line: "Now it’s asking for you by name.",
    more: "The printer is blinking again. Now it’s asking for you by name.",
    date: "4 Dec",
    keywords: "turn it off and on teams",
  },
  {
    app: "slack",
    name: "Sanne Hoekstra",
    line: "The cat left the room.",
    more: "I read the new headline to the cat. The cat left the room.",
    date: "4 Dec",
    keywords: "slack second try",
  },
  {
    app: "whatsapp",
    name: "Family",
    line: "Dad found the drone.",
    more: "Dad found the drone. It’s on the roof now. Please call.",
    date: "4 Dec",
    keywords: "lena whatsapp hid",
  },
  {
    app: "mail",
    name: "Annelie Kruger",
    line: "I booked the quiet room.",
    more: "Friday is on. I booked the quiet room. Then I told everyone. Shall we take the one with the fish?",
    date: "4 Dec",
    keywords: "mail",
  },
  {
    app: "notes",
    name: "Birthday ideas",
    line: "Socks. Not socks.",
    more: "Birthday ideas for Mum. Socks. Not socks. Flowers, then.",
    date: "2 Dec",
    keywords: "note present gift",
  },
];

export const SEARCH_HITS: ReadonlyArray<SearchHit> = [
  ...OLDER_HITS,
  ...INBOX.map((entry) => ({
    app: entry.app,
    name: entry.name,
    line: entry.foundLine ?? entry.line,
    more: entry.foundMore,
    date: entry.day,
    keywords: listKeywords(entry),
  })),
  ...RECENT_HITS,
];

/** Typed into the search by itself, and finds only the first hit. */
export const FIRST_SEARCH = "roof invoice";

export const SEARCH_EXAMPLES = ["wifi", "blue door", "restaurant", "dentist"] as const;
