import type { NoteBlock, NoteSpan } from "@airdust/contracts";
import { readItemLink } from "@airdust/shared/links/itemLink";

/** Marks the icon of each app on the page, which the text takes a copy of. */
export const NOTE_ICON_ATTRIBUTE = "data-note-icon";

/** Tells whether words are the name of a linked mail, chat or event, which is not typed in. */
export function isItemSpan({ href }: Pick<NoteSpan, "href">): boolean {
  return readItemLink(href) !== undefined;
}

function toPlainName(span: NoteSpan): NoteSpan {
  const { href: _href, ...words } = span;
  return isItemSpan(span) ? words : span;
}

/** Leaves only the names of linked mail, chats and events, for apps that cannot open them. */
export function withoutItemLinks(block: NoteBlock): NoteBlock {
  const rows = block.rows?.map((row) => row.map((cell) => cell.map(toPlainName)));
  return { ...block, spans: block.spans.map(toPlainName), ...(rows === undefined ? {} : { rows }) };
}
