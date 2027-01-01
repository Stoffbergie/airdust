import type { MailPerson, MailThreadMessage } from "@airdust/contracts";
import { nameMailbox } from "@airdust/shared/mail/automaticMail";

const NAMED_AT_MOST = 3;
const NAMED_OF_MANY = 2;

/** One recipient of a list, up to a comma that is not within quotes. */
const TYPED_RECIPIENT = /(?:"(?:\\.|[^"\\])*"|[^,"])+/g;

/** Words that start the name of a group or come second in it, as in "Everyone at Tidewell". */
const GROUP_WORDS = new Set(["at", "and", "for", "in", "of", "the", "&"]);

/** The name people call somebody by, or the whole name when it is no person's. */
function shortName({ name, email }: MailPerson): string {
  if (name === email || /[<@\d]/.test(name)) return name;
  const [last = "", first = ""] = name.split(/,\s*/);
  const words = (first === "" ? last : first).split(/\s+/);
  const [given = name, next = ""] = words;
  const isGroup = [given, next].some((word) => GROUP_WORDS.has(word.toLowerCase()));
  return isGroup ? name : given;
}

function listNames(
  people: ReadonlyArray<MailPerson>,
  nameOf: (person: MailPerson) => string,
  showAll = false,
): string {
  const isMany = !showAll && people.length > NAMED_AT_MOST;
  const named = isMany ? people.slice(0, NAMED_OF_MANY) : people;
  const names = named.map(nameOf);
  if (isMany) return `${names.join(", ")} and ${String(people.length - named.length)} others`;
  const last = names.pop() ?? "";
  return names.length === 0 ? last : `${names.join(", ")} and ${last}`;
}

function describeLists(
  { to, cc }: Pick<MailThreadMessage, "to" | "cc">,
  nameOf: (person: MailPerson) => string,
  showAll = false,
): string {
  const parts = [
    to.length > 0 ? `to ${listNames(to, nameOf, showAll)}` : "",
    cc.length > 0 ? `cc ${listNames(cc, nameOf, showAll)}` : "",
  ];
  return parts.filter((part) => part !== "").join(", ");
}

function nameInThread(person: MailPerson): string {
  return person.isMe ? "you" : shortName(person);
}

/** Says in a few words who a mail went to, as in "to you and Sanne, cc Joris". */
export function describeRecipients(message: Pick<MailThreadMessage, "to" | "cc">): string {
  return describeLists(message, nameInThread) || "Details";
}

/** Says who wrote a mail to whom by their full names, for a reader who may not be the user. */
export function describeWhoToWhom(
  message: MailThreadMessage,
  options?: { readonly showAll?: boolean },
): string {
  const sender = message.senderName || message.senderEmail;
  return `${sender} ${describeLists(message, ({ name }) => name, options?.showAll)}`.trim();
}

/** Says the same of recipients as they were typed, as in `Sanne Hoekstra <sanne@tidewell.co>`. */
export function describeTypedRecipients(recipients: string): string {
  const entries = recipients.match(TYPED_RECIPIENT) ?? [recipients];
  const people = entries.map((typed) => {
    const entry = typed.trim();
    const [, typedName = "", email = entry] = /^(.*)<([^<>]*)>$/.exec(entry) ?? [];
    const unquoted = typedName.trim().replace(/^"(.*)"$/, "$1");
    const name = nameMailbox(unquoted.replaceAll(/\\(.)/g, "$1"), email);
    return { name, email, initials: "", isMe: false };
  });
  return `to ${listNames(people, nameInThread)}`;
}

function splitWords(text: string): string {
  return ` ${text}`.toLowerCase().replaceAll(/[.@_-]/g, " ");
}

/** Finds people by the start of any word of their name or address. */
export function findPeople(
  people: ReadonlyArray<MailPerson>,
  query: string,
): ReadonlyArray<MailPerson> {
  const wanted = splitWords(query.trim());
  return people.filter(({ name, email }) => splitWords(`${name} ${email}`).includes(wanted));
}
