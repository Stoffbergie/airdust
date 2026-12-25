import { isValidEmailAddress } from "./rfc822Mbox.ts";

/** One recipient as written in a header or typed by the user. */
export interface MailAddress {
  readonly name: string;
  readonly address: string;
}

const ADDRESS_ENTRY_RE = /(?:(?<!\\)"(?:\\.|[^"\\])*"|<[^<>]*>|[^,;])+/gs;
const QUOTED_TEXT_RE = /"(?:\\.|[^"\\])*"/gs;
const NEEDS_QUOTES_RE = /[",;<>()@]/;

function splitAddressEntries(raw: string): Array<string> {
  const entries = raw.match(ADDRESS_ENTRY_RE) ?? [];
  return entries.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

function parseAddressEntry(entry: string): MailAddress | undefined {
  const bracketed = /^(.*)<([^<>]*)>$/s.exec(entry);
  const address = (bracketed?.[2] ?? entry).trim();
  if (!isValidEmailAddress(address)) return undefined;
  const name = (bracketed?.[1] ?? "")
    .trim()
    .replace(/^"(.*)"$/s, "$1")
    .replace(/\\(.)/g, "$1");
  return { name, address };
}

/** Whether an entry names someone besides the address it goes to, because a comma is missing. */
function namesSomeoneElse(entry: string): boolean {
  const [, written = "", address = ""] = /^(.*)<([^<>]*)>$/s.exec(entry) ?? [];
  const name = written.replace(QUOTED_TEXT_RE, "").toLowerCase();
  return /[<>]|\S@[^\s@.]*\.\S/.test(name.replaceAll(address.trim().toLowerCase(), ""));
}

/** Splits a recipient list on commas outside quotes, keeping entries that are not addresses. */
export function parseMailAddresses(raw: string): {
  readonly addresses: Array<MailAddress>;
  readonly invalid: Array<string>;
} {
  const addresses: Array<MailAddress> = [];
  const invalid: Array<string> = [];
  for (const entry of splitAddressEntries(raw)) {
    const parsed = parseAddressEntry(entry);
    if (parsed === undefined) invalid.push(entry);
    else addresses.push(parsed);
  }
  return { addresses, invalid };
}

/** Parses recipients the user asked for, refusing the whole list when any entry has no address. */
export function requireMailAddresses(raw: string): Array<MailAddress> {
  const { addresses, invalid } = parseMailAddresses(raw);
  if (invalid[0] !== undefined) {
    throw new Error(`"${invalid[0]}" is not an email address`);
  }
  const joined = splitAddressEntries(raw).find(namesSomeoneElse);
  if (joined !== undefined) throw new Error(`Put a comma between the addresses in "${joined}"`);
  return withoutAddresses(addresses, []);
}

/** Removes repeated recipients and everyone in `excluded`, ignoring case. */
export function withoutAddresses(
  addresses: ReadonlyArray<MailAddress>,
  excluded: ReadonlyArray<string>,
): Array<MailAddress> {
  const seen = new Set(excluded.map((address) => address.toLowerCase()));
  return addresses.filter((entry) => {
    const key = entry.address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Writes recipients as `Name <address>`, quoting names that would read as a list. */
export function formatMailAddresses(addresses: ReadonlyArray<MailAddress>): string {
  return addresses
    .map(({ name, address }) => {
      if (name.length === 0) return address;
      const shown = NEEDS_QUOTES_RE.test(name) ? `"${name.replace(/(["\\])/g, "\\$1")}"` : name;
      return `${shown} <${address}>`;
    })
    .join(", ");
}
