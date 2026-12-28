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

const QUERY_RE = /(?:^|[\s(])@(?<name>|[^\s@]{1,40}(?:\s[^\s@]{0,40}){0,4})$/u;
const WORD_TAIL_RE = /^[\p{L}\p{N}_-]+/u;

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
  if (typed === undefined) return;
  const { name, range } = typed;
  if (range.endContainer instanceof Text) {
    const tail = WORD_TAIL_RE.exec(range.endContainer.data.slice(range.endOffset))?.[0] ?? "";
    const isRestOfName = findMentions([person], name + tail).length > 0;
    if (isRestOfName) range.setEnd(range.endContainer, range.endOffset + tail.length);
  }
  select(range);
  const spans = [{ text: `@${person.name}`, mentionId: person.id }, { text: " " }];
  insertWritten(box, [{ kind: "text", spans }]);
}

function moveOutOfSelectionAndLink(box: HTMLElement): void {
  const cursor = selectionIn(box);
  if (cursor === undefined) return;
  const next = cursor.cloneRange();
  if (!next.collapsed) next.collapse(false);
  const node = next.startContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const link = element?.closest("a");
  if (link instanceof HTMLElement && box.contains(link)) {
    const after = link.nextSibling instanceof Text ? link.nextSibling : document.createTextNode("");
    if (after.parentNode === null) link.after(after);
    next.setStart(after, 0);
    next.collapse(true);
  }
  select(next);
}

function textBeforeCursor(box: HTMLElement | null): string {
  const cursor = box === null ? undefined : selectionIn(box);
  if (cursor === undefined) return box?.textContent ?? "";
  if (cursor.startContainer instanceof Text) {
    return cursor.startContainer.data.slice(0, cursor.startOffset);
  }
  const previous = cursor.startContainer.childNodes[cursor.startOffset - 1];
  return previous?.textContent ?? "";
}

function textAfterCursor(box: HTMLElement | null): string {
  const cursor = box === null ? undefined : selectionIn(box);
  if (cursor === undefined) return "";
  if (cursor.startContainer instanceof Text) {
    return cursor.startContainer.data.slice(cursor.startOffset);
  }
  const following = cursor.startContainer.childNodes[cursor.startOffset];
  return following?.textContent ?? "";
}

function stepCursorBack(box: HTMLElement): void {
  const cursor = selectionIn(box);
  if (cursor === undefined || !cursor.collapsed) return;
  if (cursor.startContainer instanceof Text && cursor.startOffset > 0) {
    const next = cursor.cloneRange();
    next.setStart(cursor.startContainer, cursor.startOffset - 1);
    next.collapse(true);
    select(next);
  }
}

/** Types an at sign where the cursor is, apart from surrounding words. */
export function insertAtSign(box: HTMLElement | null): void {
  if (box !== null) moveOutOfSelectionAndLink(box);
  const before = textBeforeCursor(box);
  const after = textAfterCursor(box);
  const prefix = /\S$/u.test(before) ? " @" : "@";
  const needsTrailingSpace = WORD_TAIL_RE.test(after);
  const text = needsTrailingSpace ? `${prefix} ` : prefix;
  insertWritten(box, [{ kind: "text", spans: [{ text }] }]);
  if (needsTrailingSpace && box !== null) stepCursorBack(box);
}

/** Takes an at sign back that nothing was typed behind. */
export function removeAtSign(box: HTMLElement | null): void {
  const typed = readTypedMention(box);
  if (typed?.name !== "") return;
  select(typed.range);
  document.execCommand("delete");
}
