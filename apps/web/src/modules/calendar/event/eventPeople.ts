import type {
  CalendarEventItem,
  ContactSuggestionView,
} from "../../../workspace/workspaceTypes.ts";
import type { EventPerson } from "../eventForm/eventForm.ts";

const MAX_FACES = 5;
const MAX_MATCHES = 3;
const MANY_CHOSEN = 2;
const ADDRESS_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.]{2,}$/;

const toKey = (email: string) => email.trim().toLowerCase();
const readDomain = (email: string) => toKey(email).split("@")[1] ?? "";

/** Everyone who can be picked, those the reader meets most first. */
export interface KnownPeople {
  /** People from earlier events and from the reader's own company, whose first name is enough. */
  readonly near: ReadonlyArray<EventPerson>;
  readonly all: ReadonlyArray<EventPerson>;
}

/** Collects who the reader meets and writes with. The addresses of the reader are left out. */
export function collectPeople(options: {
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly ownAddresses: ReadonlyArray<string>;
  readonly companyAddress: string | undefined;
}): KnownPeople {
  const own = new Set(options.ownAddresses.map(toKey));
  const company = readDomain(options.companyAddress ?? "");
  const met = new Map<string, { readonly person: EventPerson; readonly times: number }>();
  for (const person of options.events.flatMap((event) => event.attendees)) {
    const key = toKey(person.email);
    const isPerson = key !== "" && person.role !== "You" && person.role !== "Room";
    if (!isPerson || own.has(key)) continue;
    met.set(key, { person, times: (met.get(key)?.times ?? 0) + 1 });
  }
  const contacts = new Map(
    options.contacts
      .filter((contact) => contact.email.includes("@") && !own.has(toKey(contact.email)))
      .map((contact) => [toKey(contact.email), contact] as const),
  );
  const colleagues = [...contacts].filter(([key]) => company !== "" && readDomain(key) === company);
  const known = [...met]
    .toSorted(([, a], [, b]) => b.times - a.times)
    .map(([key, { person }]) => [key, contacts.get(key) ?? person] as const);
  return {
    near: [...new Map([...known, ...colleagues]).values()],
    all: [...new Map([...known, ...colleagues, ...contacts]).values()],
  };
}

export function isSamePerson(a: { readonly email: string }, b: { readonly email: string }) {
  return toKey(a.email) === toKey(b.email);
}

function matches(person: EventPerson, query: string): boolean {
  const words = [...person.name.toLowerCase().split(/[\s,]+/), toKey(person.email)];
  return person.name.toLowerCase().startsWith(query) || words.some((w) => w.startsWith(query));
}

/** Someone who is only known by a typed address. */
function readAddress(typed: string): EventPerson | undefined {
  if (!ADDRESS_RE.test(typed)) return undefined;
  const name = typed.split("@")[0] ?? typed;
  return { name, email: typed, initials: name.slice(0, 2).toUpperCase(), tint: "a" };
}

/**
 * Who to offer. Without a query a few faces the reader meets most, until enough people are chosen.
 * With one whoever it fits, or the address that was typed.
 */
export function suggestPeople(
  known: KnownPeople,
  chosen: ReadonlyArray<EventPerson>,
  query: string,
): ReadonlyArray<EventPerson> {
  const typed = query.trim().toLowerCase();
  const isLeft = (person: EventPerson) => !chosen.some((other) => isSamePerson(person, other));
  if (typed === "") {
    const count = chosen.length > MANY_CHOSEN ? 0 : MAX_FACES - chosen.length;
    return known.near.filter(isLeft).slice(0, count);
  }
  const found = known.all.filter((person) => matches(person, typed)).filter(isLeft);
  const address = readAddress(query.trim());
  if (address === undefined) return found.slice(0, MAX_MATCHES);
  if (!isLeft(address)) return [];
  const exact = found.find((person) => isSamePerson(person, address));
  if (exact !== undefined) {
    return [exact, ...found.filter((person) => person !== exact)].slice(0, MAX_MATCHES);
  }
  return [address, ...found].slice(0, MAX_MATCHES);
}

/** The first name, which is enough for a face the reader knows. */
export function toFirstName(person: EventPerson): string {
  const [first = person.name, last] = person.name.split(/,\s*/);
  return (last ?? first).split(" ")[0] || person.email;
}
