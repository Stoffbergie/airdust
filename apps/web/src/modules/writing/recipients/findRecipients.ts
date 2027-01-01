import { isUnreadAddress } from "@airdust/shared/mail/automaticMail";

import { foldSearch } from "./foldSearch.ts";
import { hasPhone, isWholePhone, listPhones } from "./phones.ts";
import { emailOf, lastAtOf, lastWayOf, type Recipient, toMailRecipient } from "./recipients.ts";

const COMPLETE_ADDRESS_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@.,;<>]{2,}$/;
const MAX_FOUND = 40;
const MAX_FIRST = 8;

function toWords(text: string): ReadonlyArray<string> {
  return foldSearch(text)
    .split(/\s+/)
    .flatMap((word) => (word.includes("-") ? [word, ...word.split("-")] : [word]))
    .filter((word) => word !== "");
}

function listPlaces({ ways }: Recipient): ReadonlyArray<string> {
  return ways.flatMap((way) => (way.kind === "chat" ? [way.workspaceName] : []));
}

/** Whether a whole number or address is typed, and it is theirs. */
function isExactly(recipient: Recipient, typed: string): boolean {
  const email = emailOf(recipient)?.toLowerCase();
  return isWholePhone(recipient, typed) || email === typed.toLowerCase();
}

/** How well somebody fits what is typed, the best first, or nothing when they do not. */
function rankRecipient(recipient: Recipient, typed: string): number | undefined {
  const query = foldSearch(typed.trim().replace(/^#/, ""));
  if (isExactly(recipient, typed)) return -1;
  if (hasPhone(recipient, typed)) return 1;
  if (typed.startsWith("#") && recipient.kind !== "channel") return undefined;
  if (foldSearch(recipient.name).startsWith(query)) return 0;
  const isChat = recipient.kind !== "person";
  const terms = toWords(query);
  const places = isChat || terms.length > 1 ? listPlaces(recipient) : [];
  const words = toWords([recipient.name, emailOf(recipient) ?? "", ...places].join(" "));
  if (terms.every((term) => words.some((word) => word.startsWith(term)))) return 1;
  const isInside = isChat && terms.every((term) => words.some((word) => word.includes(term)));
  return isInside ? 2 : undefined;
}

/** Those written with last, and then the others by name. */
function compareRecent(a: Recipient, b: Recipient): number {
  return lastAtOf(b) - lastAtOf(a) || a.name.localeCompare(b.name);
}

function comparePeopleFirst(a: Recipient, b: Recipient): number {
  return Number(b.kind === "person") - Number(a.kind === "person");
}

/** The people to choose from before anything is typed, or the chats when there are no people. */
export function listFirstRecipients(everyone: ReadonlyArray<Recipient>): ReadonlyArray<Recipient> {
  const people = everyone.filter(
    (recipient) => recipient.kind === "person" && !isUnreadAddress(emailOf(recipient) ?? ""),
  );
  return (people.length > 0 ? people : everyone).toSorted(compareRecent).slice(0, MAX_FIRST);
}

/** Finds who is meant by a name, an address or a number. A whole new address is somebody too. */
export function findRecipients(
  everyone: ReadonlyArray<Recipient>,
  typed: string,
  takesAddresses: boolean,
): ReadonlyArray<Recipient> {
  const query = typed.trim();
  const found = everyone
    .flatMap((recipient) => {
      const rank = rankRecipient(recipient, query);
      return rank === undefined ? [] : [{ recipient, rank }];
    })
    .toSorted(
      (a, b) =>
        a.rank - b.rank ||
        comparePeopleFirst(a.recipient, b.recipient) ||
        compareRecent(a.recipient, b.recipient),
    )
    .slice(0, MAX_FOUND)
    .map(({ recipient }) => recipient);
  const isNewAddress =
    takesAddresses &&
    COMPLETE_ADDRESS_RE.test(query) &&
    !found.some((recipient) => emailOf(recipient) === query.toLowerCase());
  return isNewAddress ? [toMailRecipient({ name: "", email: query }), ...found] : found;
}

/** Tells apart those with the same name, and says where a channel is. */
export function describeRecipient(recipient: Recipient, hasNamesake: boolean): string {
  if (!hasNamesake) return "";
  const email = emailOf(recipient);
  if (email !== undefined) return email;
  const phone = listPhones(recipient)[0];
  const way = lastWayOf(recipient.ways);
  return phone ?? (way?.kind === "chat" ? way.workspaceName : "");
}
