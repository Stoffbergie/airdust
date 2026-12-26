import {
  formatMailAddresses,
  type MailAddress,
  readTypedRecipients,
  type TypedRecipient,
} from "@airdust/shared/mailAddresses";

import type { ContactSuggestionView } from "./workspaceTypes.ts";

const COMPLETE_ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;
const MAX_SUGGESTIONS = 4;

function listTopLevelSeparators(value: string): ReadonlyArray<number> {
  const positions: Array<number> = [];
  let inQuotes = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (inQuotes) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === "," || ch === ";") positions.push(i);
  }
  return positions;
}

function findLastRecipientStart(before: string): number {
  const seps = listTopLevelSeparators(before);
  const lastEnd = seps.at(-1);
  if (lastEnd === undefined) return -1;
  let start = (seps.at(-2) ?? -1) + 1;
  while (start < lastEnd && /\s/.test(before[start] ?? "")) start += 1;
  return start < lastEnd ? start : -1;
}

/** What is typed at the end of a list, after the last comma outside quotes or angle brackets. */
function findTyped(value: string): { readonly before: string; readonly typed: string } {
  const lastSep = listTopLevelSeparators(value).at(-1) ?? -1;
  let end = lastSep + 1;
  while (end < value.length && /\s/.test(value[end] ?? "")) end += 1;
  return { before: value.slice(0, end), typed: value.slice(end) };
}

function findAddressAngle(typed: string): number {
  let inQuotes = false;
  for (let i = 0; i < typed.length; i += 1) {
    const ch = typed[i];
    if (ch === "\\" && inQuotes) {
      i += 1;
      continue;
    }
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === "<" && !inQuotes) return i;
  }
  return -1;
}

function stripOpeningQuote(text: string): string {
  const trimmed = text.trim();
  return trimmed.startsWith('"') && !trimmed.slice(1).includes('"')
    ? trimmed.slice(1).trimStart()
    : trimmed;
}

/** Leaves out the start of a name with a comma in it, such as "Doe, Ja" for "Doe, Jane". */
function dropStartOfName(before: string, typed: string, name: string): string {
  const start = findLastRecipientStart(before);
  if (start === -1) return before;
  const angle = findAddressAngle(typed);
  const head = angle === -1 ? typed : typed.slice(0, angle);
  const written = stripOpeningQuote(`${before.slice(start)}${head}`).toLowerCase();
  return written.length > 0 && name.toLowerCase().startsWith(written)
    ? before.slice(0, start)
    : before;
}

function readAngleParts(typed: string): { readonly label: string; readonly addr: string } | null {
  const angle = findAddressAngle(typed);
  if (angle === -1) return null;
  const close = typed.indexOf(">", angle + 1);
  if (close !== -1 && typed.slice(close + 1).trim().length > 0) return null;
  const label = typed
    .slice(0, angle)
    .trim()
    .replace(/^"|"$/g, "")
    .replace(/\\([\\"])/g, "$1")
    .toLowerCase();
  const addr = (close === -1 ? typed.slice(angle + 1) : typed.slice(angle + 1, close))
    .trim()
    .toLowerCase();
  return { label, addr };
}

function matchesAngleRecipient(
  before: string,
  typed: string,
  person: Pick<ContactSuggestionView, "name" | "email">,
): boolean {
  const parts = readAngleParts(typed);
  if (parts === null) return false;
  const { label, addr } = parts;
  const personEmail = person.email.toLowerCase();
  if (addr.length > 0 && !personEmail.startsWith(addr)) return false;
  if (personEmail === addr) return true;
  if (COMPLETE_ADDRESS_RE.test(addr)) return false;
  const atIndex = addr.indexOf("@");
  if (atIndex >= 0 && !addr.slice(atIndex + 1).includes(".")) return true;
  return (
    label.length === 0 ||
    dropStartOfName(before, typed, person.name) !== before ||
    person.name.toLowerCase().startsWith(label) ||
    personEmail.startsWith(label)
  );
}

/** Replaces what is typed at the end of a list with the chosen contact, keeping the others. */
export function completeRecipient(
  value: string,
  { name, email }: Pick<ContactSuggestionView, "name" | "email">,
): string {
  const { before, typed } = findTyped(value);
  const recipient = formatMailAddresses([{ name, address: email }]);
  return `${dropStartOfName(before, typed, name)}${recipient}, `;
}

function keepTrailingIncomplete(before: string): {
  readonly prefix: string;
  readonly incomplete: string;
} {
  const start = findLastRecipientStart(before);
  if (start === -1) return { prefix: before, incomplete: "" };
  const tail = before.slice(start);
  if (readTypedRecipients(tail)[0]?.person !== undefined) {
    return { prefix: before, incomplete: "" };
  }
  return { prefix: before.slice(0, start), incomplete: tail };
}

/** Adds somebody to a list, keeping any unrelated unfinished recipient text intact. */
export function addRecipient(
  value: string,
  person: Pick<ContactSuggestionView, "name" | "email">,
): string {
  const { before, typed } = findTyped(value);
  if (typed.trim().length === 0) return completeRecipient(value, person);
  if (readTypedRecipients(typed)[0]?.person !== undefined) {
    return completeRecipient(`${value}, `, person);
  }
  const query = stripOpeningQuote(typed).toLowerCase();
  const matchesPerson =
    findAddressAngle(typed) !== -1
      ? matchesAngleRecipient(before, typed, person)
      : query.length > 0 &&
        (person.name.toLowerCase().startsWith(query) ||
          person.email.toLowerCase().startsWith(query) ||
          dropStartOfName(before, typed, person.name) !== before);
  if (matchesPerson) return completeRecipient(value, person);
  const recipient = formatMailAddresses([{ name: person.name, address: person.email }]);
  const { prefix, incomplete } = keepTrailingIncomplete(before);
  return `${prefix}${recipient}, ${incomplete}${typed}`;
}

/** What a recipient field shows: those that are complete, and what is being typed after them. */
export interface ShownRecipients {
  readonly chosen: ReadonlyArray<TypedRecipient>;
  readonly typed: string;
}

/** Splits a list for its field. The last one is complete when nobody is typing it any more. */
export function splitRecipients(value: string, isTyping: boolean): ShownRecipients {
  const { before, typed } = findTyped(value);
  const chosen = readTypedRecipients(before);
  const last = readTypedRecipients(typed);
  const isComplete = !isTyping && last.length === 1 && last[0]?.person !== undefined;
  return isComplete ? { chosen: [...chosen, ...last], typed: "" } : { chosen, typed };
}

/** Writes what a recipient field shows as one list again. */
export function joinRecipients({ chosen, typed }: ShownRecipients): string {
  return `${chosen.map(({ raw }) => `${raw}, `).join("")}${typed}`;
}

/** What somebody is called where they get a mail: by their name, or by address without one. */
function nameRecipient(
  { name, address }: MailAddress,
  contacts: ReadonlyArray<ContactSuggestionView>,
): string {
  const email = address.toLowerCase();
  const contact = contacts.find((entry) => entry.email.toLowerCase() === email);
  return name || contact?.name || address;
}

/** The addresses of those on a mail whose name somebody else on it has too, in lower case. */
export function findNamesakes(
  lists: ReadonlyArray<string>,
  contacts: ReadonlyArray<ContactSuggestionView>,
): ReadonlySet<string> {
  const addressesByName = new Map<string, Set<string>>();
  for (const { person } of lists.flatMap(readTypedRecipients)) {
    if (person === undefined) continue;
    const name = nameRecipient(person, contacts).toLowerCase();
    const addresses = addressesByName.get(name) ?? new Set();
    addressesByName.set(name, addresses.add(person.address.toLowerCase()));
  }
  return new Set([...addressesByName.values()].flatMap((all) => (all.size > 1 ? [...all] : [])));
}

/** Names each recipient for a list on screen, also when somebody is on it twice. */
export function keyRecipients(
  chosen: ReadonlyArray<TypedRecipient>,
): ReadonlyArray<{ readonly key: string; readonly recipient: TypedRecipient }> {
  const seen = new Map<string, number>();
  return chosen.map((recipient) => {
    const times = (seen.get(recipient.raw) ?? 0) + 1;
    seen.set(recipient.raw, times);
    return { key: `${recipient.raw}:${String(times)}`, recipient };
  });
}

/** The contacts whose name or address has what is typed in it, those starting with it first. */
export function findContacts(
  contacts: ReadonlyArray<ContactSuggestionView>,
  { chosen, typed }: ShownRecipients,
): ReadonlyArray<ContactSuggestionView> {
  const query = stripOpeningQuote(typed).toLowerCase();
  if (query.length === 0 || COMPLETE_ADDRESS_RE.test(query)) return [];
  const added = new Set(chosen.map(({ person }) => person?.address.toLowerCase()));
  const matches = contacts
    .filter(({ email }) => !added.has(email.toLowerCase()))
    .map((contact) => ({ contact, words: ` ${contact.name} ${contact.email}`.toLowerCase() }))
    .filter(({ words }) => words.includes(query));
  const isStart = ({ words }: { readonly words: string }) => words.includes(` ${query}`);
  return [...matches.filter(isStart), ...matches.filter((match) => !isStart(match))]
    .slice(0, MAX_SUGGESTIONS)
    .map(({ contact }) => contact);
}

/** The recipients in one pasted line: a name with its address in the next cell, or one per cell. */
function readPastedLine(line: string): Array<string> {
  const cells = line
    .split("\t")
    .map((cell) => cell.replace(/[,;\s]+$/, "").trim())
    .filter((cell) => cell.length > 0);
  const [name = "", address = ""] = cells;
  const email = /^<?([^\s@<>]+@[^\s@<>]+)>?$/.exec(address)?.[1];
  const isPerson = cells.length === 2 && email !== undefined && !name.includes("@");
  return isPerson ? [formatMailAddresses([{ name, address: email }])] : cells;
}

/**
 * The text to insert for pasted lines or cells, with commas between the people in them and those
 * already there, since a one-line field would join them. An address on the line after its name
 * stays with it. Text on one line is left to the browser.
 */
export function separatePastedRecipients(
  input: Pick<HTMLInputElement, "value" | "selectionStart" | "selectionEnd">,
  pasted: string,
): string | undefined {
  const text = pasted.trim();
  if (!/[\r\n\t]/.test(text)) return undefined;
  const lines = text.replace(/^([^@\s][^@\r\n]*)[\r\n]\s*(?=<)/gm, "$1 ").split(/[\r\n]+/);
  const before = input.value.slice(0, input.selectionStart ?? undefined).trimEnd();
  const after = input.value.slice(input.selectionEnd ?? input.value.length).trimStart();
  const start = /[^,;]$/.test(before) ? ", " : "";
  const end = /^[^,;]/.test(after) ? ", " : "";
  return `${start}${lines.flatMap(readPastedLine).join(", ")}${end}`;
}
