import type { ChatRow } from "./chatRows.ts";

/** A line of the chat list, with the time of the message it got its place for. */
export interface PlacedChat {
  readonly row: ChatRow;
  readonly placedMs: number;
}

/** What someone sees of the list and is doing with it. Places are counted in lines from the top. */
export interface ChatListView {
  readonly firstVisible: number;
  readonly lastVisible: number;
  readonly lastWhole: number;
  readonly isAtTop: boolean;
  readonly isPointedAt: boolean;
  /** The pointer or the window was just left, so chats that arrived late can go to their place. */
  readonly isLeaving: boolean;
  readonly openId: string;
  /** A chat not listed before, or listed without a time, is news when its message came after this. */
  readonly newsFromMs: number;
}

/** Puts every chat in its own place, newest first. */
export function placeByTime(rows: ReadonlyArray<ChatRow>): ReadonlyArray<PlacedChat> {
  return rows.map((row) => ({ row, placedMs: row.lastMs }));
}

function placeAroundOpenChat(
  rows: ReadonlyArray<ChatRow>,
  placed: ReadonlyArray<PlacedChat>,
  view: ChatListView,
): ReadonlyArray<PlacedChat> {
  const chats = [...placeByTime(rows)];
  const isOpen = (chat: PlacedChat) => chat.row.id === view.openId;
  const wasVisible = placed.slice(0, view.lastWhole + 1).some(isOpen);
  const index = chats.findIndex(isOpen);
  if (wasVisible && index > view.lastWhole) {
    chats.splice(view.lastWhole, 0, ...chats.splice(index, 1));
  }
  return chats;
}

function placeAroundVisibleChats(
  rows: ReadonlyArray<ChatRow>,
  placed: ReadonlyArray<PlacedChat>,
  view: ChatListView,
): ReadonlyArray<PlacedChat> {
  const known = new Map(placed.map((chat) => [chat.row.id, chat.placedMs]));
  const current = new Map(rows.map((row) => [row.id, row]));
  const visible = placed.slice(view.firstVisible, view.lastVisible + 1).flatMap((chat) => {
    const row = current.get(chat.row.id);
    return row === undefined ? [] : [{ ...chat, row }];
  });
  const ranks = new Map(rows.map((row, rank) => [row.id, rank]));
  const rankOf = (chat: PlacedChat) => ranks.get(chat.row.id) ?? 0;
  const middle = visible.map(rankOf).sort((a, b) => a - b)[Math.floor(visible.length / 2)];
  if (middle === undefined) return placeByTime(rows);
  const visibleIds = new Set(visible.map((chat) => chat.row.id));
  const others = rows
    .filter((row) => !visibleIds.has(row.id))
    .map((row) => {
      const isRecent = row.lastMs > view.newsFromMs;
      return { row, placedMs: known.get(row.id) ?? (isRecent ? 0 : row.lastMs) };
    });
  const goesAbove = (chat: PlacedChat) => !view.isAtTop && rankOf(chat) < middle;
  return [...others.filter(goesAbove), ...visible, ...others.filter((chat) => !goesAbove(chat))];
}

/**
 * Takes in changed chats without moving the ones on screen. The rest is put in order around them.
 * Only at the top of the list a new message brings its chat up, and never while the pointer is on a
 * chat that would move away. The open chat stays in view then as well. Chats that arrived late go
 * to their place once the list is left.
 */
export function arrangeChats(
  rows: ReadonlyArray<ChatRow>,
  placed: ReadonlyArray<PlacedChat>,
  view: ChatListView,
): ReadonlyArray<PlacedChat> {
  const known = new Map(placed.map((chat) => [chat.row.id, chat.placedMs]));
  const hasNews = rows.some((row) => row.lastMs > (known.get(row.id) || view.newsFromMs));
  const mayReorder = view.isAtTop && !view.isPointedAt;
  return mayReorder && (hasNews || view.isLeaving)
    ? placeAroundOpenChat(rows, placed, view)
    : placeAroundVisibleChats(rows, placed, view);
}

/** How many lines the chats on screen moved down. */
export function countLinesMoved(
  before: ReadonlyArray<PlacedChat>,
  after: ReadonlyArray<PlacedChat>,
  view: ChatListView,
): number {
  const places = new Map(after.map((chat, place) => [chat.row.id, place]));
  const moves = before
    .flatMap((chat, place) => {
      const isVisible = place >= view.firstVisible && place <= view.lastVisible;
      const newPlace = places.get(chat.row.id);
      return isVisible && newPlace !== undefined ? [newPlace - place] : [];
    })
    .sort((a, b) => a - b);
  return moves[Math.floor(moves.length / 2)] ?? 0;
}
