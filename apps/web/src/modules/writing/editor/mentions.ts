import type { ChatPersonToMention, PeopleToMentionView } from "@airdust/contracts";

import { insertName } from "./mentionEditing.ts";
import { insertWritten, selectionIn } from "./writtenEditing.ts";

/** Somebody a message can name. The id is theirs in Teams or Slack, or their address in a mail. */
export type MentionPerson = ChatPersonToMention;

/** Whom a message can name: who is in a chat, or who gets the mail. */
export type MentionSource =
  | { readonly channelId: string; readonly isInThread?: boolean | undefined }
  | { readonly people: ReadonlyArray<MentionPerson> };

const QUERY_RE = /(?:^|[\s(])@(?<name>|[^\s@]{1,40}(?:\s[^\s@]{0,40}){0,4})$/u;
const MAX_OTHERS = 30;
const WORD_TAIL_RE = /^[\p{L}\p{N}_-]+/u;

function toWords(text: string): ReadonlyArray<string> {
  const plain = text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
  return plain.split(/\s+/).filter((word) => word.length > 0);
}

/** Finds the people whose name has a word that starts with each typed one, best matches first. */
function findMentions(
  people: ReadonlyArray<MentionPerson>,
  typed: string,
): ReadonlyArray<MentionPerson> {
  const wanted = toWords(typed);
  const found = people
    .map((person) => ({ person, words: toWords(`${person.name} ${person.id}`) }))
    .filter(({ words }) =>
      wanted.every((start) =>
        words.some((word) => word.replace(/^[^\p{L}\p{N}]+/u, "").startsWith(start)),
      ),
    );
  const startsWithIt = ({ words }: (typeof found)[number]) =>
    words[0]?.startsWith(wanted[0] ?? "") === true;
  return [...found.filter(startsWithIt), ...found.filter((entry) => !startsWithIt(entry))].map(
    ({ person }) => person,
  );
}

/** How much of "everyone" has to be typed. With less, a person with such a name is more likely. */
const MIN_EVERYONE_TYPED = 3;

/**
 * Finds what reaches everyone, by its name or by that word itself, which `@here` is not as it only
 * reaches those who are active. Before anything is typed it only comes behind people, so that Enter
 * never picks it by accident.
 */
function findEveryone(
  { everyone, here }: PeopleToMentionView,
  typed: string,
): ReadonlyArray<MentionPerson> {
  if (typed === "" && here.length === 0) return [];
  const word = typed.trim().toLowerCase();
  const isAsked = word.length >= MIN_EVERYONE_TYPED && "everyone".startsWith(word);
  return isAsked ? everyone.filter(({ id }) => id !== "here") : findMentions(everyone, typed);
}

/**
 * Finds whom to offer for what is typed. Those who are here come first, and people before what
 * reaches everyone. While it is not known who is here, that is behind all of them.
 */
export function findPeopleToMention(
  people: PeopleToMentionView,
  typed: string,
): PeopleToMentionView {
  const here = [...findMentions(people.here, typed), ...findMentions(people.groups, typed)];
  const others = findMentions(people.others, typed).slice(0, MAX_OTHERS);
  const everyone = findEveryone(people, typed);
  return {
    ...people,
    here: people.isComplete ? [...here, ...everyone] : here,
    groups: [],
    everyone: [],
    others: people.isComplete ? others : [...others, ...everyone],
  };
}

/** Reads the name that is being typed behind an at sign, with where it stands. */
export function readTypedMention(
  box: HTMLElement | null,
): { readonly name: string; readonly range: Range } | undefined {
  const cursor = box === null ? undefined : selectionIn(box);
  const node = cursor?.startContainer;
  if (cursor?.collapsed !== true || !(node instanceof Text)) return undefined;
  const name = QUERY_RE.exec(node.data.slice(0, cursor.startOffset))?.groups?.["name"];
  if (name === undefined || node.parentElement?.closest("a") instanceof HTMLElement)
    return undefined;
  const range = cursor.cloneRange();
  range.setStart(node, cursor.startOffset - name.length - 1);
  return { name, range };
}

function select(range: Range): void {
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** Names a person in place of what is typed behind the at sign. A word that was there stays. */
export function insertMention(box: HTMLElement | null, person: MentionPerson): void {
  const typed = readTypedMention(box);
  if (box === null || typed === undefined) return;
  const { name, range } = typed;
  if (range.endContainer instanceof Text) {
    const tail = WORD_TAIL_RE.exec(range.endContainer.data.slice(range.endOffset))?.[0] ?? "";
    const isRestOfName = name !== "" && findMentions([person], name + tail).length > 0;
    if (isRestOfName) range.setEnd(range.endContainer, range.endOffset + tail.length);
  }
  select(range);
  insertName(box, { text: `@${person.name}`, mentionId: person.id });
}

/** Puts the cursor behind the selection and behind a link it is in. */
function moveOutOfSelectionAndLink(box: HTMLElement): void {
  const cursor = selectionIn(box);
  if (cursor === undefined) return;
  const { endContainer: node } = cursor;
  const link = (node instanceof Element ? node : node.parentElement)?.closest("a");
  const isInLink = link instanceof HTMLElement && box.contains(link);
  if (cursor.collapsed && !isInLink) return;
  const next = cursor.cloneRange();
  next.collapse(false);
  if (isInLink) next.setStartAfter(link);
  next.collapse(true);
  select(next);
}

/** The text on the same line right before the cursor, as far as it has one format. */
function textBeforeCursor(box: HTMLElement): string {
  const cursor = selectionIn(box);
  if (cursor === undefined) return box.textContent;
  const { startContainer: node, startOffset } = cursor;
  if (!(node instanceof Text)) return node.childNodes[startOffset - 1]?.textContent ?? "";
  if (startOffset > 0) return node.data.slice(0, startOffset);
  return node.previousSibling?.textContent ?? "";
}

/** Types an at sign where the cursor is, apart from the word before it. */
export function insertAtSign(box: HTMLElement | null): void {
  if (box === null) return;
  moveOutOfSelectionAndLink(box);
  const text = /\S$/u.test(textBeforeCursor(box)) ? " @" : "@";
  insertWritten(box, [{ kind: "text", spans: [{ text }] }]);
}

/** Takes an at sign back that nothing was typed behind. */
export function removeAtSign(box: HTMLElement | null): void {
  const typed = readTypedMention(box);
  if (typed?.name !== "") return;
  select(typed.range);
  document.execCommand("delete");
}
