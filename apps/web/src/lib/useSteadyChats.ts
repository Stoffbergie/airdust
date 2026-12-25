// @effect-diagnostics globalDate:off
import {
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { leaveChatList, type LeftChatList, readLeftChatList } from "./chatListPlace.ts";
import type { ChatRow } from "./chatRows.ts";
import {
  arrangeChats,
  type ChatListView,
  countLinesMoved,
  placeByTime,
  type PlacedChat,
} from "./steadyChats.ts";
import { LINE_HEIGHT, ROW_HEIGHT } from "./useRowsInView.ts";

export const LIST_PADDING = 8;
const NEWS_AGE_MS = 2 * 60_000;

interface ChatOrder {
  readonly chats: ReadonlyArray<PlacedChat>;
  /** Where the list has to scroll to, to leave the chats on screen where they were. */
  readonly scrollTop?: number | undefined;
}

type ListMoment = "arriving" | "scrolling" | "leaving";

function readView(list: HTMLElement, openId: string, moment: ListMoment): ChatListView {
  const top = list.scrollTop - LIST_PADDING;
  const bottom = top + list.clientHeight;
  return {
    firstVisible: Math.max(0, Math.floor(top / LINE_HEIGHT)),
    lastVisible: Math.floor(bottom / LINE_HEIGHT),
    lastWhole: Math.floor((bottom - ROW_HEIGHT) / LINE_HEIGHT),
    isAtTop: list.scrollTop < 1 && moment !== "scrolling",
    isPointedAt: list.matches(":hover"),
    isLeaving: moment === "leaving",
    openId,
    newsFromMs: Date.now() - NEWS_AGE_MS,
  };
}

function isAloneAtTop(list: HTMLElement | null): boolean {
  return list !== null && list.scrollTop < 1 && !list.matches(":hover");
}

function isInOrder({ chats }: ChatOrder): boolean {
  return chats.every(({ row }, place) => row.lastMs >= (chats[place + 1]?.row.lastMs ?? 0));
}

/** Tells while a chat is being pressed, and calls back once that is over or the window is left. */
function usePressedChat(onOver: () => void): {
  readonly isPressed: RefObject<boolean>;
  readonly onPointerDown: (event: PointerEvent) => void;
} {
  const isPressed = useRef(false);
  useEffect(() => {
    let clickTimer: number | undefined;
    const finish = () => {
      isPressed.current = false;
      onOver();
    };
    const release = () => {
      if (!isPressed.current) return;
      window.clearTimeout(clickTimer);
      clickTimer = window.setTimeout(finish);
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", finish);
    return () => {
      window.clearTimeout(clickTimer);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", finish);
    };
  }, [onOver]);
  const onPointerDown = (event: PointerEvent) => {
    isPressed.current = (event.target as Element).closest("[data-chat-id]") !== null;
  };
  return { isPressed, onPointerDown };
}

/** Scrolls along with the chats on screen, and tells once whether a scroll was its own. */
function useScrollAlong(listRef: RefObject<HTMLElement | null>, order: ChatOrder) {
  const scrolledTo = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null || order.scrollTop === undefined) return;
    list.scrollTop = order.scrollTop;
    scrolledTo.current = list.scrollTop;
  }, [listRef, order]);
  return useCallback(() => {
    const isOwnScroll = listRef.current?.scrollTop === scrolledTo.current;
    scrolledTo.current = undefined;
    return isOwnScroll;
  }, [listRef]);
}

function countLinesToFollow(
  before: ReadonlyArray<PlacedChat>,
  after: ReadonlyArray<PlacedChat>,
  view: ChatListView,
): number {
  return view.isAtTop ? 0 : countLinesMoved(before, after, view);
}

/** Starts at the newest chat, or with the chats on screen that were there when the list was left. */
function startOrder(rows: ReadonlyArray<ChatRow>, left: LeftChatList | null): ChatOrder {
  if (left === null) return { chats: placeByTime(rows) };
  const chats = arrangeChats(rows, left.chats, left.view);
  const linesMoved = countLinesToFollow(left.chats, chats, left.view);
  return { chats, scrollTop: left.scrollTop + linesMoved * LINE_HEIGHT };
}

interface LatestChats {
  readonly rows: ReadonlyArray<ChatRow>;
  readonly openId: string;
  readonly openCount: number;
  readonly order: ChatOrder;
}

/** Remembers what the list shows when the reader goes to another section. */
function useNoteOnLeaving(
  listRef: RefObject<HTMLElement | null>,
  latest: RefObject<LatestChats>,
): void {
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const noteLatest = () => {
      const { openId, openCount, order } = latest.current;
      const view = readView(list, openId, "leaving");
      leaveChatList({ chats: order.chats, view, scrollTop: list.scrollTop, openCount });
    };
    return noteLatest;
  }, [listRef, latest]);
}

/**
 * Brings the open chat into view, also when it is listed only after it was opened. A list that
 * starts where it was left stays there.
 */
function useOpenChatInView(
  listRef: RefObject<HTMLElement | null>,
  isPressed: RefObject<boolean>,
  isPlaceKept: boolean,
  open: { readonly id: string; readonly openCount: number; readonly isListed: boolean },
) {
  const { id, openCount, isListed } = open;
  const shown = useRef(isPlaceKept ? open : undefined);
  useEffect(() => {
    const list = listRef.current;
    const isJustOpened = shown.current?.openCount !== openCount;
    if (!isJustOpened && shown.current?.isListed === isListed) return;
    shown.current = { id, openCount, isListed };
    if (list === null || !isListed) return;
    const row = list.querySelector<HTMLElement>(`[data-chat-id="${CSS.escape(id)}"]`);
    if (row === null) return;
    const mayScroll = isJustOpened ? !isPressed.current : !list.matches(":hover");
    if (mayScroll) row.scrollIntoView({ block: "nearest" });
    if (list.contains(document.activeElement)) row.focus({ preventScroll: true });
  }, [listRef, isPressed, id, openCount, isListed]);
}

/** Keeps the chats on screen where they are while others arrive, move or go. */
export function useSteadyChats(rows: ReadonlyArray<ChatRow>, openId: string, openCount: number) {
  const listRef = useRef<HTMLDivElement>(null);
  const [left] = useState(() => readLeftChatList(openCount));
  const [order, setOrder] = useState(() => startOrder(rows, left));
  const latest = useRef({ rows, openId, openCount, order });
  const consumeOwnScroll = useScrollAlong(listRef, order);

  const takeIn = useCallback((moment: ListMoment) => {
    const list = listRef.current;
    const { current } = latest;
    if (list === null) {
      setOrder({ chats: placeByTime(current.rows) });
      return;
    }
    const view = readView(list, current.openId, moment);
    const before = current.order.chats;
    const chats = arrangeChats(current.rows, before, view);
    const isSameOrder = chats.every(({ row }, place) => row.id === before[place]?.row.id);
    if (moment === "scrolling" && isSameOrder) return;
    const linesMoved = countLinesToFollow(before, chats, view);
    const scrollTop = linesMoved === 0 ? undefined : list.scrollTop + linesMoved * LINE_HEIGHT;
    setOrder({ chats, scrollTop });
  }, []);
  const leave = useCallback(() => takeIn("leaving"), [takeIn]);
  const { isPressed, onPointerDown } = usePressedChat(leave);

  useLayoutEffect(() => {
    const hasChanged = latest.current.rows !== rows;
    latest.current = { rows, openId, openCount, order };
    if (hasChanged && !isPressed.current) takeIn("arriving");
  }, [takeIn, isPressed, rows, openId, openCount, order]);
  useNoteOnLeaving(listRef, latest);

  const isListed = order.chats.some(({ row }) => row.id === openId);
  useOpenChatInView(listRef, isPressed, left !== null, { id: openId, openCount, isListed });

  /** Late chats go where they belong once they are out of view, or once the scroll ends at the top. */
  const sortWhileScrolling = () => {
    const isOwnScroll = consumeOwnScroll();
    if (isPressed.current || isOwnScroll || isInOrder(order)) return;
    if (!isAloneAtTop(listRef.current)) takeIn("scrolling");
  };
  const sortAtTop = () => {
    if (isPressed.current || isInOrder(order)) return;
    if (isAloneAtTop(listRef.current)) leave();
  };
  return {
    chats: order.chats,
    listRef,
    startsAt: order.scrollTop ?? 0,
    isPlaceKept: left !== null,
    listProps: {
      ref: listRef,
      onPointerDown,
      onPointerLeave: () => {
        if (!isPressed.current) leave();
      },
      onScroll: sortWhileScrolling,
      onScrollEnd: sortAtTop,
    },
  };
}
