import type {
  ChatPersonToMention,
  WrittenLine,
  WrittenSpan,
  WrittenText,
} from "@airdust/contracts";
import { refuse } from "@airdust/shared/app/knownFailure";
import { findCodeKinds } from "@airdust/shared/writing/writtenMarkdown";
import {
  isStyledSpan,
  joinMentions,
  readPlainText,
  toPlainText,
} from "@airdust/shared/writing/writtenText";

import type { StoreDb } from "../../../../store/StoreDb.ts";
import { queryPeopleToMention } from "../../../chat/store/list/NewChatQuery.ts";
import type { AgentText } from "./agentDraftRow.ts";

/**
 * How a connection names a person, by name or address: `<@Ann Lee>`. In code it is only an example.
 * An at sign without the brackets may start a name too.
 */
const MENTION_RE =
  /`[^`\n]+`|<@[^\S\n]*(?<given>[^<>\s][^<>\n]*)>|(?<=(?:^|\s)\(?)(?<typed>@)(?=\S)/g;
const NAME_GOES_ON_RE = /^(?:[\p{L}\p{N}_-]|\.[\p{L}\p{N}])/u;
const MAX_NAMED = 5;
const MAX_NAME_LENGTH = 256;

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
  /** Known to be in the chat, and the groups it can name. */
  readonly here: ReadonlyArray<ChatPersonToMention>;
  /** By how their names are compared with what was typed. */
  readonly byTypedName: ReadonlyMap<string, ReadonlyArray<ChatPersonToMention>>;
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

/**
 * Finds who is named by a whole name typed without brackets, which is what `@Ann Lee` looks like.
 * The longest name counts. One that several people have, or somebody who is not known to be in the
 * chat, stays words.
 */
function findTypedPerson(
  { here, people, byTypedName }: Mentionable,
  words: string,
): { readonly person: ChatPersonToMention; readonly length: number } | undefined {
  const typed = words.toLowerCase();
  const [longest = ""] = [...byTypedName.keys()]
    .filter((name) => typed.startsWith(name) && !NAME_GOES_ON_RE.test(words.slice(name.length)))
    .toSorted((a, b) => b.length - a.length);
  const { length } = longest;
  const [person, namesake] = (byTypedName.get(longest) ?? []).filter((one) => people.includes(one));
  if (person === undefined || namesake !== undefined || !here.includes(person)) return undefined;
  return { person, length };
}

/** The words on the same line that stand around a span with another look. */
interface Around {
  readonly before: string;
  readonly after: string;
}

/** Finds the people a span names, with where it does. */
function findNamed(span: WrittenSpan, { before, after }: Around, mentionable: Mentionable) {
  return [...span.text.matchAll(MENTION_RE)].flatMap(({ 0: whole, index: start, groups }) => {
    if (groups?.["typed"] !== undefined) {
      const isInWord = start === 0 && /[^\s(]$/.test(before);
      const named = findTypedPerson(
        mentionable,
        (span.text.slice(start + 1, start + 1 + MAX_NAME_LENGTH) + after).slice(0, MAX_NAME_LENGTH),
      );
      if (named === undefined || isInWord || span.href !== undefined) return [];
      if (start + 1 + named.length > span.text.length) return [];
      return [{ person: named.person, start, end: start + 1 + named.length }];
    }
    const given = groups?.["given"]?.trim();
    if (given === undefined) return [];
    if (span.href !== undefined) {
      refuse(
        "<@Name> cannot be part of a link. Nothing was written. Put it before or after the link",
      );
    }
    return [{ person: requirePerson(mentionable, given), start, end: start + whole.length }];
  });
}

/** Splits words at the people they name. */
function nameInSpan(
  span: WrittenSpan,
  around: Around,
  mentionable: Mentionable,
): ReadonlyArray<WrittenSpan> {
  const spans: Array<WrittenSpan> = [];
  let cursor = 0;
  for (const { person, start, end } of findNamed(span, around, mentionable)) {
    if (start < cursor) continue;
    const { id, name } = person;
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

/** Writes accents the way names have them, and leaves addresses and code as they are. */
function normalizeWords(text: string): string {
  return text.replaceAll(/`[^`\n]+`|\S+/g, (part) =>
    /^`|\//.test(part) ? part : part.normalize(),
  );
}

function nameInLine(line: WrittenLine, mentionable: Mentionable): ReadonlyArray<WrittenSpan> {
  const spans = line.spans.map((span) => ({ ...span, text: normalizeWords(span.text) }));
  const words = joinWords({ ...line, spans });
  let end = 0;
  return spans.flatMap((span) => {
    const start = end;
    end += span.text.length;
    const before = words.charAt(start - 1);
    const after = words.slice(end, end + MAX_NAME_LENGTH);
    return nameInSpan(span, { before, after }, mentionable);
  });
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
 * Has a chat message name the people a connection wrote as `<@Name>`. It is refused when that is
 * nobody or several people, so that no other person is told. A whole name behind an at sign counts
 * too, when it can only be one person who is known to be in the chat. With the brackets, somebody
 * else counts while not everyone in it is known. WhatsApp only takes the words themselves.
 */
export function nameMentions(
  store: StoreDb,
  channelId: string,
  { text, written }: AgentText,
): AgentText {
  if (channelId.startsWith("whatsapp:")) refuseMentions({ text, written });
  if (channelId.startsWith("whatsapp:") || !text.includes("@")) return { text, written };
  const lines = written ?? readPlainText(text);
  const { groups, others, isComplete, ...known } = queryPeopleToMention(store.db, channelId, {
    isInThread: false,
  });
  const here = [...known.here, ...groups];
  const everyone = [...here, ...others].filter(({ name }) => name !== "");
  const byTypedName = Map.groupBy(everyone, ({ name }) => name.normalize().toLowerCase());
  const mentionable = isComplete
    ? { here, byTypedName, people: here, outsiders: others }
    : { here, byTypedName, people: [...here, ...others], outsiders: [] };
  const isCode = findCode(lines);
  if (hasSplitMentions(lines.filter((_, index) => isCode[index] !== true))) {
    refuse("Put bold and other marks around <@Name>, not inside it. Nothing was written");
  }
  const named = lines.map((line, index) => {
    if (isCode[index] === true) return line;
    return { ...line, spans: nameInLine(line, mentionable) };
  });
  const isNaming = named.some(({ spans }) =>
    spans.some(({ mentionId }) => mentionId !== undefined),
  );
  if (!isNaming) return { text, written };
  return { text: toPlainText(named, { withAddresses: true }), written: named };
}
