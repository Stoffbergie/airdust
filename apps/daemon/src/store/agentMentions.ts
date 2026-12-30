import type { ChatPersonToMention, ChatSourceId, WrittenSpan } from "@airdust/contracts";
import { refuse } from "@airdust/shared/knownFailure";
import { readPlainText, toPlainText } from "@airdust/shared/writtenText";

import type { AgentText } from "./agentDraftRow.ts";
import { queryPeopleToMention } from "./NewChatQuery.ts";
import type { StoreDb } from "./StoreDb.ts";

/** How a connection names a person, by name or address: `<@Ann Lee>`. */
const MENTION_RE = /<@([^<>\n]+)>/g;
const MAX_NAMED = 5;

function toComparable(text: string): string {
  return text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().trim();
}

/** Finds who has this whole name or address, or else whose name has words that start like it. */
function findPeople(
  people: ReadonlyArray<ChatPersonToMention>,
  given: string,
): ReadonlyArray<ChatPersonToMention> {
  const wanted = toComparable(given);
  const exact = people.filter(({ name, email = "" }) =>
    [name, email].some((known) => toComparable(known) === wanted),
  );
  if (exact.length > 0) return exact;
  const starts = wanted.split(/\s+/);
  return people.filter(({ name }) => {
    const words = toComparable(name).split(/\s+/);
    return starts.every((start) => words.some((word) => word.startsWith(start)));
  });
}

function describePeople(people: ReadonlyArray<ChatPersonToMention>): string {
  const named = people
    .slice(0, MAX_NAMED)
    .map(({ name, email }) => (email === undefined ? name : `${name} (${email})`));
  const others = people.length - named.length;
  return others > 0 ? `${named.join(", ")} and ${String(others)} more` : named.join(", ");
}

function requirePerson(
  people: ReadonlyArray<ChatPersonToMention>,
  given: string,
): ChatPersonToMention {
  const found = findPeople(people, given);
  const [person] = found;
  if (person === undefined) {
    refuse(`Nobody called ${given} was found in this chat, so nothing was written. Check the name`);
  }
  if (found.length === 1) return person;
  return refuse(
    `Several people fit ${given}: ${describePeople(found)}. Nothing was written. Give the whole name or the address`,
  );
}

/** Splits words at the people they name. */
function nameInSpan(
  span: WrittenSpan,
  people: ReadonlyArray<ChatPersonToMention>,
): ReadonlyArray<WrittenSpan> {
  return span.text
    .split(MENTION_RE)
    .map((text, index) => {
      if (index % 2 === 0) return { ...span, text };
      const { id, name } = requirePerson(people, text.trim());
      return { ...span, href: undefined, text: `@${name}`, mentionId: id };
    })
    .filter(({ text }) => text.length > 0);
}

function hasMentions({ text }: AgentText): boolean {
  return text.search(MENTION_RE) !== -1;
}

/** Refuses a mail that names people the way a chat message does. */
export function refuseMentions(message: AgentText): void {
  if (hasMentions(message)) {
    refuse("Only Teams and Slack messages can name people. Write the name without <@ and >");
  }
}

/**
 * Has a chat message name the people a connection wrote as `<@Name>`. It is refused when that is
 * nobody or several people, so that no other person is told. Somebody who is not known to be in the
 * chat counts only while not everyone in it is known.
 */
export function nameMentions(
  store: StoreDb,
  chat: { readonly channelId: string; readonly source: ChatSourceId },
  { text, written }: AgentText,
): AgentText {
  if (!hasMentions({ text })) return { text, written };
  if (chat.source === "whatsapp") refuseMentions({ text });
  const { here, others, isComplete } = queryPeopleToMention(store.db, chat.channelId);
  const people = isComplete ? here : [...here, ...others];
  const lines = written ?? readPlainText(text);
  const named = lines.map((line) => ({
    ...line,
    spans: line.spans.flatMap((span) => nameInSpan(span, people)),
  }));
  return { text: toPlainText(named, { withAddresses: true }), written: named };
}
