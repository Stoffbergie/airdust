import { useCallback, useMemo, useSyncExternalStore } from "react";

import type { InboxItem } from "../../workspace/workspaceTypes.ts";

type MarkName = "flagged" | "unread";

interface InboxMark {
  readonly isOn: boolean;
  /** The version of the item that has it. Unknown until the daemon took it. */
  readonly storedInRev: number | undefined;
}

const marks = new Map<string, InboxMark>();
/** What is on its way to the daemon. */
const storing = new Map<string, Promise<boolean>>();
/** The version each item has by now, as every stored mark makes a new one. */
const storedRevs = new Map<string, number>();
let loadedItems: ReadonlyArray<InboxItem> = [];
const listeners = new Set<() => void>();

function toKey(id: string, name: MarkName): string {
  return `${id} ${name}`;
}

/** Forgets the stored marks that every loaded copy of their item has, or whose item is gone. */
function forgetLoadedMarks(): void {
  for (const [key, { storedInRev }] of marks) {
    if (storedInRev === undefined) continue;
    const id = key.slice(0, key.lastIndexOf(" "));
    const copies = loadedItems.filter((item) => item.id === id);
    if (copies.every((item) => item.rev >= storedInRev)) marks.delete(key);
  }
  for (const id of storedRevs.keys()) {
    if (!loadedItems.some((item) => item.id === id)) storedRevs.delete(id);
  }
}

function setMark(key: string, mark: InboxMark | undefined): void {
  if (mark === undefined) marks.delete(key);
  else marks.set(key, mark);
  forgetLoadedMarks();
  for (const listener of listeners) listener();
}

/** Takes every item that is loaded now, the copies in several lists included. */
export function noteLoadedItems(items: ReadonlyArray<InboxItem>): void {
  loadedItems = items;
  forgetLoadedMarks();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function isShown(item: InboxItem, mark: InboxMark | undefined): mark is InboxMark {
  return mark !== undefined && (mark.storedInRev === undefined || item.rev < mark.storedInRev);
}

function applyMarks(
  item: InboxItem,
  flagged: InboxMark | undefined,
  unread: InboxMark | undefined,
): InboxItem {
  const shownFlagged = isShown(item, flagged) ? flagged.isOn : item.flagged;
  const shownUnread = isShown(item, unread) ? unread.isOn : item.unread;
  if (shownFlagged === item.flagged && shownUnread === item.unread) return item;
  return { ...item, flagged: shownFlagged, unread: shownUnread };
}

/** The item with the flag and unread mark a person just gave it. */
export function readMarkedItem(item: InboxItem): InboxItem {
  return applyMarks(
    item,
    marks.get(toKey(item.id, "flagged")),
    marks.get(toKey(item.id, "unread")),
  );
}

function useMark(id: string, name: MarkName): InboxMark | undefined {
  const key = toKey(id, name);
  return useSyncExternalStore(
    subscribe,
    useCallback(() => marks.get(key), [key]),
  );
}

/**
 * The item with the flag and unread mark a person just gave it, only for showing. What follows from
 * a mark, such as telling the sender that a message was read, waits for the item itself.
 */
export function useMarkedItem(item: InboxItem): InboxItem {
  const flagged = useMark(item.id, "flagged");
  const unread = useMark(item.id, "unread");
  return useMemo(() => applyMarks(item, flagged, unread), [item, flagged, unread]);
}

/** The flag a person just gave an item, until the item itself has it. */
export function useAskedFlag(item: InboxItem | undefined): boolean | undefined {
  const mark = useMark(item?.id ?? "", "flagged");
  return item !== undefined && isShown(item, mark) ? mark.isOn : undefined;
}

/**
 * Stores a mark, and once more when it changed meanwhile, so the last one asked for stays. An
 * unread mark without an answer may have been stored, so the next one is always sent.
 */
async function storeMark(
  item: InboxItem,
  { key, name, wasOn }: { readonly key: string; readonly name: MarkName; readonly wasOn: boolean },
  store: (isOn: boolean) => Promise<boolean>,
): Promise<boolean> {
  let storedIsOn: boolean | undefined = wasOn;
  for (;;) {
    const asked = marks.get(key);
    const isOn = asked?.isOn === true;
    if (await store(isOn)) {
      storedIsOn = isOn;
      storedRevs.set(item.id, Math.max(item.rev, storedRevs.get(item.id) ?? 0) + 1);
    } else if (marks.get(key) === asked) {
      setMark(key, undefined);
      return false;
    } else if (name === "unread") {
      storedIsOn = undefined;
    }
    if (storedIsOn !== undefined && marks.get(key)?.isOn === storedIsOn) {
      setMark(key, { isOn: storedIsOn, storedInRev: storedRevs.get(item.id) ?? item.rev });
      return true;
    }
  }
}

/** Shows a mark at once and has the daemon store it, or takes it back when that fails. */
export function changeMark(
  item: InboxItem,
  change: { readonly name: MarkName; readonly isOn: boolean },
  store: (isOn: boolean) => Promise<boolean>,
): Promise<boolean> {
  const key = toKey(item.id, change.name);
  const wasOn = readMarkedItem(item)[change.name];
  setMark(key, { isOn: change.isOn, storedInRev: undefined });
  const running =
    storing.get(key) ??
    storeMark(item, { key, name: change.name, wasOn }, store).finally(() => storing.delete(key));
  storing.set(key, running);
  return running;
}
