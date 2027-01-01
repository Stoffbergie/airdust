import { KnownFailure } from "../app/knownFailure.ts";

/** One recipient as written in a header or typed by the user. */
export interface MailAddress {
  readonly name: string;
  readonly address: string;
}

const EMAIL_ADDRESS_RE = /^[^\s@<>",;\r\n]+@[^\s@<>",;\r\n][^\s@<>",;\r\n.]*\.[^\s@<>",;\r\n]+$/;
const ADDRESS_ENTRY_RE = /(?:(?<!\\)"(?:\\.|[^"\\])*"|<[^<>]*>|[^,;])+/gs;
const NEEDS_QUOTES_RE = /[",;<>()@]/;

/** Validates a bare RFC 5322 email address without angle brackets or header breaks. */
export function isValidEmailAddress(address: string): boolean {
  return EMAIL_ADDRESS_RE.test(address.trim());
}

function splitAddressEntries(raw: string): Array<string> {
  const entries = raw.match(ADDRESS_ENTRY_RE) ?? [];
  return entries.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

function stripQuotedText(raw: string): string {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    if (raw[i] !== '"') {
      out += raw[i];
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < raw.length && raw[end] !== '"') {
      end += raw[end] === "\\" ? 2 : 1;
    }
    if (end >= raw.length) return `${out}${raw.slice(i)}`;
    i = end + 1;
  }
  return out;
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
  const name = stripQuotedText(written).toLowerCase();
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

/** One entry of a recipient list as it was typed, with who it is once that is clear. */
export interface TypedRecipient {
  readonly raw: string;
  readonly person?: MailAddress | undefined;
}

/** Reads a recipient list the way sending it does, also when some of it is not an address yet. */
export function readTypedRecipients(raw: string): Array<TypedRecipient> {
  return splitAddressEntries(raw).map((entry) => ({
    raw: entry,
    person: namesSomeoneElse(entry) ? undefined : parseAddressEntry(entry),
  }));
}

/** Parses recipients the user asked for, refusing the whole list when any entry has no address. */
export function requireMailAddresses(raw: string): Array<MailAddress> {
  const { addresses, invalid } = parseMailAddresses(raw);
  if (invalid[0] !== undefined) {
    throw new KnownFailure(`"${invalid[0]}" is not an email address`);
  }
  const joined = splitAddressEntries(raw).find(namesSomeoneElse);
  if (joined !== undefined)
    throw new KnownFailure(`Put a comma between the addresses in "${joined}"`);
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

const isTrailingSeparator = (ch: string) => ch === "," || ch === ";" || ch.trim() === "";

function trimTrailingSeparators(raw: string): string {
  let end = raw.length;
  while (end > 0 && isTrailingSeparator(raw[end - 1] ?? "")) end -= 1;
  return raw.slice(0, end);
}

function isSameAddressList(a: string, b: string): boolean {
  const normalize = (list: string) => {
    const { addresses, invalid } = parseMailAddresses(list);
    return invalid.length === 0
      ? formatMailAddresses(addresses)
      : trimTrailingSeparators(list.trim());
  };
  return normalize(a) === normalize(b);
}

/** Whether two custom recipient-and-subject sets name the same people and subject. */
export function isSameMailPeople(
  a: { readonly to: string; readonly cc: string; readonly bcc: string; readonly subject: string },
  b: { readonly to: string; readonly cc: string; readonly bcc: string; readonly subject: string },
): boolean {
  return (
    a.subject === b.subject &&
    isSameAddressList(a.to, b.to) &&
    isSameAddressList(a.cc, b.cc) &&
    isSameAddressList(a.bcc, b.bcc)
  );
}
