import type { CalendarAttachedItem, GlobalSearchResponse, SearchHitView } from "@airdust/contracts";

const MAX_ROWS = 6;

function readHit(hit: SearchHitView): CalendarAttachedItem | undefined {
  const { kind, targetSection } = hit;
  const canKeep = kind !== "calendar" && kind !== "agent" && hit.title !== "";
  if (!canKeep || (targetSection !== "inbox" && targetSection !== "chats")) return undefined;
  const author = kind === "mail" ? hit.subtitle.split(" · ")[0] : undefined;
  return {
    kind,
    source: hit.source,
    accountId: hit.accountId,
    title: hit.title,
    author,
    targetSection,
    targetId: hit.targetId,
    channelId: hit.channelId,
    threadParentId: hit.threadParentId,
  };
}

/** Names what an attached item points at. The same mail can be found more than once. */
export const toItemKey = (item: CalendarAttachedItem) =>
  [
    item.kind,
    item.source,
    item.accountId,
    item.targetId,
    item.threadParentId,
    item.attachmentId,
  ].join(" ");

function dedupeNew(
  items: ReadonlyArray<CalendarAttachedItem>,
  keptKeys: ReadonlySet<string>,
): Array<CalendarAttachedItem> {
  const unique = new Map(items.map((item) => [toItemKey(item), item]));
  return [...unique].flatMap(([key, item]) => (keptKeys.has(key) ? [] : [item]));
}

/** What was found that can be kept with an event, without what is kept already. */
export function listAttachables(
  found: GlobalSearchResponse,
  kept: ReadonlyArray<CalendarAttachedItem>,
): ReadonlyArray<CalendarAttachedItem> {
  const hits = [found.bestMatch, ...found.related].flatMap((hit) => {
    const item = hit && readHit(hit);
    return item === undefined ? [] : [item];
  });
  const files = found.attachments
    .filter((file) => file.name !== "")
    .map((file): CalendarAttachedItem => ({
      kind: "attachment",
      source: file.source,
      accountId: file.accountId,
      title: file.name,
      author: file.author,
      targetSection: file.targetSection,
      targetId: file.targetId,
      channelId: file.channelId,
      threadParentId: file.threadParentId,
      attachmentId: file.id,
    }));
  const keptKeys = new Set(kept.map(toItemKey));
  const freshHits = dedupeNew(hits, keptKeys);
  const freshFiles = dedupeNew(files, keptKeys);
  const fileSlots = Math.min(freshFiles.length, 2);
  const pickedHits = freshHits.slice(0, MAX_ROWS - fileSlots);
  const pickedFiles = freshFiles.slice(0, MAX_ROWS - pickedHits.length);
  return [...pickedHits, ...pickedFiles];
}
