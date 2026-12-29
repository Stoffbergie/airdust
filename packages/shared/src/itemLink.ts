import type { NoteLinkTarget } from "@airdust/contracts";

/** The link that opens the inbox itself. */
export const INBOX_LINK = "airdust://inbox";

/** Where a mail, chat, event, reminder or request of an assistant is opened. */
export interface ItemPlace extends Omit<NoteLinkTarget, "name" | "hint" | "source"> {
  readonly source: NoteLinkTarget["source"] | "reminders" | "agents";
}

const ITEM_LINK_PATTERN =
  /^airdust:\/\/(mail|teams|slack|whatsapp|calendar|reminders|agents)\/\?(.*)$/;
const ITEM_SOURCES: Readonly<Record<string, ItemPlace["source"]>> = {
  mail: "mail",
  teams: "teams",
  slack: "slack",
  whatsapp: "whatsapp",
  calendar: "calendar",
  reminders: "reminders",
  agents: "agents",
};

/** Writes the link that opens a mail, chat, event, reminder or request in Airdust. */
export function writeItemLink(place: ItemPlace): string {
  const { source, targetId, channelId, threadParentId } = place;
  const ids = Object.entries({ targetId, channelId, threadParentId }).flatMap(([name, id]) =>
    id === undefined ? [] : [[name, id]],
  );
  return `airdust://${source}/?${new URLSearchParams(ids).toString()}`;
}

const CALL_LINK_PREFIX = "airdust://call/?";

/** Writes the link that answers a call. */
export function writeCallLink(callId: string): string {
  return `${CALL_LINK_PREFIX}${new URLSearchParams({ id: callId }).toString()}`;
}

/** Reads which call a link answers, or returns undefined for any other link. */
export function readCallLink(href: string): string | undefined {
  if (!href.startsWith(CALL_LINK_PREFIX)) return undefined;
  return new URLSearchParams(href.slice(CALL_LINK_PREFIX.length)).get("id") ?? undefined;
}

/** Reads a link to a mail, chat or event, or returns undefined for any other link. */
export function readItemLink(href: string | undefined): ItemPlace | undefined {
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
