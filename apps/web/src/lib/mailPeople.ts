import type { MailPerson, MailThreadMessage } from "@airdust/contracts";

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

function listNames(people: ReadonlyArray<MailPerson>): string {
  const isMany = people.length > NAMED_AT_MOST;
  const named = isMany ? people.slice(0, NAMED_OF_MANY) : people;
  const names = named.map((person) => (person.isMe ? "you" : shortName(person)));
  if (isMany) return `${names.join(", ")} and ${String(people.length - named.length)} others`;
  const last = names.pop() ?? "";
  return names.length === 0 ? last : `${names.join(", ")} and ${last}`;
}

/** Says in a few words who a mail went to, as in "to you and Sanne, cc Joris". */
export function describeRecipients({ to, cc }: Pick<MailThreadMessage, "to" | "cc">): string {
  const parts = [
    to.length > 0 ? `to ${listNames(to)}` : "",
    cc.length > 0 ? `cc ${listNames(cc)}` : "",
  ];
  return parts.filter((part) => part !== "").join(", ") || "Details";
}

/** Says the same of recipients as they were typed, as in `Sanne Hoekstra <sanne@tidewell.co>`. */
export function describeTypedRecipients(recipients: string): string {
  const entries = recipients.match(TYPED_RECIPIENT) ?? [recipients];
  const people = entries.map((typed) => {
    const entry = typed.trim();
    const [, typedName = "", email = entry] = /^(.*)<([^<>]*)>$/.exec(entry) ?? [];
    const unquoted = typedName.trim().replace(/^"(.*)"$/, "$1");
    const name = unquoted.replaceAll(/\\(.)/g, "$1") || email;
    return { name, email, initials: "", isMe: false };
  });
  return `to ${listNames(people)}`;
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
