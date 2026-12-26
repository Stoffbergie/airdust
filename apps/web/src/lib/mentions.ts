import type { ChannelMemberView } from "@airdust/contracts";

import { insertWritten, selectionIn } from "./writtenEditing.ts";

/** Somebody a message can name. The id is theirs in Teams or Slack, or their address in a mail. */
export type MentionPerson = Pick<
  ChannelMemberView,
  "id" | "name" | "initials" | "tint" | "avatarUrl"
>;

/** Whom a message can name: who is in a chat, or who gets the mail. */
export type MentionSource =
  | { readonly channelId: string }
  | { readonly people: ReadonlyArray<MentionPerson> };

const QUERY_RE = /(?:^|[\s(])@(?<name>[^\s@]{0,40}|[^\s@]{1,40}\s[^\s@]{0,40})$/u;

function toWords(text: string): ReadonlyArray<string> {
  const plain = text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
  return plain.split(/\s+/).filter((word) => word.length > 0);
}

/** Finds the people whose name has a word that starts with each typed one, best matches first. */
export function findMentions(
  people: ReadonlyArray<MentionPerson>,
  typed: string,
): ReadonlyArray<MentionPerson> {
  const wanted = toWords(typed);
  const found = people
    .map((person) => ({ person, words: toWords(`${person.name} ${person.id}`) }))
    .filter(({ words }) =>
      wanted.every((start) => words.some((word) => word.replace(/^\W+/, "").startsWith(start))),
    );
  const startsWithIt = ({ words }: (typeof found)[number]) =>
    words[0]?.startsWith(wanted[0] ?? "") === true;
  return [...found.filter(startsWithIt), ...found.filter((entry) => !startsWithIt(entry))].map(
    ({ person }) => person,
  );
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

/** Names a person in place of what is typed behind the at sign. */
export function insertMention(box: HTMLElement | null, person: MentionPerson): void {
  const typed = readTypedMention(box);
  if (typed === undefined) return;
  select(typed.range);
  const spans = [{ text: `@${person.name}`, mentionId: person.id }, { text: " " }];
  insertWritten(box, [{ kind: "text", spans }]);
}

function textBeforeCursor(box: HTMLElement | null): string {
  const cursor = box === null ? undefined : selectionIn(box);
  if (cursor === undefined) return box?.textContent ?? "";
  return cursor.startContainer instanceof Text
    ? cursor.startContainer.data.slice(0, cursor.startOffset)
    : "";
}

/** Types an at sign where the cursor is, apart from the word before it. */
export function insertAtSign(box: HTMLElement | null): void {
  const before = textBeforeCursor(box);
  insertWritten(box, [{ kind: "text", spans: [{ text: /\S$/u.test(before) ? " @" : "@" }] }]);
}

/** Takes an at sign back that nothing was typed behind. */
export function removeAtSign(box: HTMLElement | null): void {
  const typed = readTypedMention(box);
  if (typed?.name !== "") return;
  select(typed.range);
  document.execCommand("delete");
}
