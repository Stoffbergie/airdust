import type { NoteBlock, NoteLinkTarget, NoteSpan } from "@airdust/contracts";

const ITEM_LINK_PATTERN = /^airdust:\/\/(mail|teams|slack|whatsapp|calendar|reminders)\/\?(.*)$/;
const ITEM_SOURCES: Readonly<Record<string, NoteItemPlace["source"]>> = {
  mail: "mail",
  teams: "teams",
  slack: "slack",
  whatsapp: "whatsapp",
  calendar: "calendar",
  reminders: "reminders",
};

/** Marks the icon of each app on the page, which the text takes a copy of. */
export const NOTE_ICON_ATTRIBUTE = "data-note-icon";

/** Where a mail, chat, event or reminder is opened from a note. */
export interface NoteItemPlace extends Omit<NoteLinkTarget, "name" | "hint" | "source"> {
  readonly source: NoteLinkTarget["source"] | "reminders";
}

/** Writes the link that a note keeps for a mail, chat or event. */
export function writeItemLink(place: NoteItemPlace): string {
  const { source, targetId, channelId, threadParentId } = place;
  const ids = Object.entries({ targetId, channelId, threadParentId }).flatMap(([name, id]) =>
    id === undefined ? [] : [[name, id]],
  );
  return `airdust://${source}/?${new URLSearchParams(ids).toString()}`;
}

/** Reads a link to a mail, chat or event, or returns undefined for any other link. */
export function readItemLink(href: string | undefined): NoteItemPlace | undefined {
  const [, rawSource, ids] = ITEM_LINK_PATTERN.exec(href ?? "") ?? [];
  const source =
    rawSource !== undefined && Object.hasOwn(ITEM_SOURCES, rawSource)
      ? ITEM_SOURCES[rawSource]
      : undefined;
  if (source === undefined) return undefined;
  const params = new URLSearchParams(ids);
  return {
    source,
    targetId: params.get("targetId") ?? undefined,
    channelId: params.get("channelId") ?? undefined,
    threadParentId: params.get("threadParentId") ?? undefined,
  };
}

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
