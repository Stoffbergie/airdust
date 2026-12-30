import type {
  ChatPersonToMention,
  WrittenLine,
  WrittenSpan,
  WrittenText,
} from "@airdust/contracts";
import { refuse } from "@airdust/shared/knownFailure";
import { findCodeKinds } from "@airdust/shared/writtenMarkdown";
import {
  isStyledSpan,
  joinMentions,
  readPlainText,
  toPlainText,
} from "@airdust/shared/writtenText";

import type { AgentText } from "./agentDraftRow.ts";
import { queryPeopleToMention } from "./NewChatQuery.ts";
import type { StoreDb } from "./StoreDb.ts";

/** How a connection names a person, by name or address: `<@Ann Lee>`. In code it is only an example. */
const MENTION_RE = /`[^`\n]+`|<@[^\S\n]*(?<given>[^<>\s][^<>\n]*)>/g;
const MAX_NAMED = 5;

function toComparable(text: string): string {
  return text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().trim();
}

/** Whether every word given starts another word of a name. */
function startsWordsOf(name: string, given: string): boolean {
  const words = toComparable(name).split(/\s+/);
  const longestFirst = given.split(/\s+/).toSorted((a, b) => b.length - a.length);
  return longestFirst.every((start) => {
    const place = words.findIndex((word) => word.startsWith(start));
    if (place !== -1) words.splice(place, 1);
    return place !== -1;
  });
}

/** Finds who has this address or whole name, or else whose name has words that start like it. */
function findPeople(
  people: ReadonlyArray<ChatPersonToMention>,
  given: string,
): ReadonlyArray<ChatPersonToMention> {
  const withAddress = people.filter(({ email }) => email?.toLowerCase() === given.toLowerCase());
  if (withAddress.length > 0) return withAddress;
  const wanted = toComparable(given);
  const withName = people.filter(({ name }) => toComparable(name) === wanted);
  const isWhole = withName.length > 0 || given.includes("@");
  return isWhole ? withName : people.filter(({ name }) => startsWordsOf(name, wanted));
}

function describePeople(people: ReadonlyArray<ChatPersonToMention>): string {
  const named = people
    .slice(0, MAX_NAMED)
    .map(({ name, email }) => (email === undefined ? name : `${name} (${email})`));
  const others = people.length - named.length;
  return others > 0 ? `${named.join(", ")} and ${String(others)} more` : named.join(", ");
}

/** Whom a message in a chat can name. */
interface Mentionable {
  readonly people: ReadonlyArray<ChatPersonToMention>;
  /** Known in the account, but as far as Airdust knows not in the chat. */
  readonly outsiders: ReadonlyArray<ChatPersonToMention>;
}

function requirePerson({ people, outsiders }: Mentionable, given: string): ChatPersonToMention {
  const found = findPeople(people, given);
  const [person] = found;
  if (person !== undefined && found.length === 1) {
    const { name } = person;
    const namesakes = people.filter((one) => one.name.normalize() === name.normalize());
    if (namesakes.length === 1) return person;
    refuse(
      `Several people here are called ${name}, and a draft cannot show which one is meant. Nothing was written. Write the name without <@ and >`,
    );
  }
  if (found.length > 1) {
    refuse(
      `Several people fit ${given}: ${describePeople(found)}. Nothing was written. Give the whole name or the address`,
    );
  }
  const isOutsider = findPeople(outsiders, given).length > 0;
  return refuse(
    isOutsider
      ? `${given} is not in this chat as far as Airdust knows, so nothing was written. Somebody who just joined is known once the person opens the list of people in this chat`
      : `Nobody called ${given} was found in this chat, so nothing was written. Check the name`,
  );
}

/** Writes who a message names the way a connection does. */
export function writeMentions(written: WrittenText): WrittenText {
  return joinMentions(written).map((line) => ({
    ...line,
    spans: line.spans.map(({ mentionId, ...span }) =>
      mentionId === undefined ? span : { ...span, text: `<${span.text}>` },
    ),
  }));
}

/** Finds where words name somebody. */
function findMentions(text: string) {
  return [...text.matchAll(MENTION_RE)].flatMap(({ 0: whole, index, groups }) => {
    const given = groups?.["given"]?.trim();
    return given === undefined ? [] : [{ given, start: index, end: index + whole.length }];
  });
}

/** Splits words at the people they name. */
function nameInSpan(span: WrittenSpan, mentionable: Mentionable): ReadonlyArray<WrittenSpan> {
  const spans: Array<WrittenSpan> = [];
  let cursor = 0;
  for (const { given, start, end } of findMentions(span.text)) {
    if (span.href !== undefined) {
      refuse(
        "<@Name> cannot be part of a link. Nothing was written. Put it before or after the link",
      );
    }
    const { id, name } = requirePerson(mentionable, given);
    spans.push({ ...span, text: span.text.slice(cursor, start) });
    spans.push({ ...span, text: `@${name}`, mentionId: id });
    cursor = end;
  }
  spans.push({ ...span, text: span.text.slice(cursor) });
  return spans.filter(({ text }) => text.length > 0);
}

function joinWords({ spans }: WrittenLine): string {
  return spans.map(({ text }) => text).join("");
}

function countInSpans({ spans }: WrittenLine): number {
  return spans.reduce((total, { text }) => total + findMentions(text).length, 0);
}

function hasMentions(lines: WrittenText): boolean {
  return lines.some((line) => countInSpans(line) > 0 || findMentions(joinWords(line)).length > 0);
}

/** Whether a bold or other mark stands inside `<@Name>`, which splits it. */
function hasSplitMentions(lines: WrittenText): boolean {
  return lines.some((line) => findMentions(joinWords(line)).length > countInSpans(line));
}

/** Tells of each line whether it is code, in which nobody is named. */
function findCode(lines: WrittenText): ReadonlyArray<boolean> {
  const written = lines.map((line) => {
    if (line.spans.some(isStyledSpan)) return "";
    if (line.kind === "quote") return `> ${joinWords(line)}`;
    return line.kind === "text" ? joinWords(line) : "";
  });
  return findCodeKinds(written).map((kind) => kind !== undefined);
}

/** Refuses words that name people the way a chat message does, where that tells nobody. */
export function refuseMentions({ text, written }: AgentText): void {
  const lines = written ?? readPlainText(text);
  const isCode = findCode(lines);
  if (hasMentions(lines.filter((_, index) => isCode[index] !== true))) {
    refuse("Only Teams and Slack messages can name people. Write the name without <@ and >");
  }
}

/**
 * Has a whole name typed as `@Ann Lee` or `@design-team` count as naming them, which is what it
 * looks like. A name that several people have stays the words it is.
 */
function markTypedNames(
  line: WrittenLine,
  people: ReadonlyArray<ChatPersonToMention>,
): WrittenLine {
  const names = people.map(({ name }) => name).toSorted((a, b) => b.length - a.length);
  const single = names.filter((name) => names.indexOf(name) === names.lastIndexOf(name));
  const isTyped = (name: string) => line.spans.some(({ text }) => text.includes(`@${name}`));
  const typed = single.filter(isTyped).map((name) => RegExp.escape(name));
  if (typed.length === 0) return line;
  const typedRe = new RegExp(`(?<![^\\s(])@(${typed.join("|")})(?![\\p{L}\\p{N}_-])`, "gu");
  const spans = line.spans.map((span) =>
    span.href === undefined ? { ...span, text: span.text.replace(typedRe, "<@$1>") } : span,
  );
  return { ...line, spans };
}

/**
 * Has a chat message name the people a connection wrote as `<@Name>`. It is refused when that is
 * nobody or several people, so that no other person is told. Somebody who is not known to be in the
 * chat counts only while not everyone in it is known. WhatsApp only takes the words themselves.
 */
export function nameMentions(
  store: StoreDb,
  channelId: string,
  { text, written }: AgentText,
): AgentText {
  if (channelId.startsWith("whatsapp:")) refuseMentions({ text, written });
  const typed = written ?? readPlainText(text);
  if (!text.includes("@")) return { text, written };
  const { here, others, isComplete } = queryPeopleToMention(store.db, channelId);
  const mentionable = isComplete
    ? { people: here, outsiders: others }
    : { people: [...here, ...others], outsiders: [] };
  const isCode = findCode(typed);
  const lines = typed.map((line, index) =>
    isCode[index] === true ? line : markTypedNames(line, mentionable.people),
  );
  const prose = lines.filter((_, index) => isCode[index] !== true);
  if (!hasMentions(prose)) return { text, written };
  if (hasSplitMentions(prose)) {
    refuse("Put bold and other marks around <@Name>, not inside it. Nothing was written");
  }
  const named = lines.map((line, index) => {
    if (isCode[index] === true) return line;
    return { ...line, spans: line.spans.flatMap((span) => nameInSpan(span, mentionable)) };
  });
  return { text: toPlainText(named, { withAddresses: true }), written: named };
}
