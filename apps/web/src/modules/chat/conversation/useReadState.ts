// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

import { showFailure } from "../../../window/notices.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { isFolderRow, readMessageArrival } from "../../inbox/inboxItems.ts";
import { changeMark, readMarkedItem } from "../../inbox/inboxMarks.ts";
import type { OpenConversation } from "./useOpenChat.ts";

const DWELL_MS = 2_000;

/**
 * Marks an item read because it was opened, after what is still on its way for it. It also carries
 * an unread mark that is asked for meanwhile, which is not refused without a word.
 */
export function markOpenedRead(item: InboxItemView): void {
  if (!readMarkedItem(item).unread) return;
  const store = (isUnread: boolean) =>
    callDaemonRpc(isUnread ? "inbox.markUnread" : "inbox.markRead", { id: item.id }).then(
      () => true,
      (err: unknown) => {
        if (isUnread) showFailure(err, "That could not be changed");
        return false;
      },
    );
  void changeMark(item, { name: "unread", isOn: false }, store);
}

interface HeldChat {
  readonly rowId: string;
  readonly channelId: string;
  readonly openCount: number;
  readonly messageArrivedAt: number;
}

interface OpenedChat {
  readonly conversation: OpenConversation;
  /** How often a chat was opened from the search or a link, or `null` while none is on screen. */
  readonly openCount: number | null;
  /** Finds a row in the list on screen, such as the snoozed ones, or else in the inbox. */
  readonly findItem: (id: string) => InboxItem | null | undefined;
}

function hasNewsSince(held: HeldChat, row: InboxItemView | null | undefined): boolean {
  return row !== undefined && row !== null && readMessageArrival(row) > held.messageArrivedAt;
}

/**
 * Keeps a chat that was opened from the search or a link unread once it was marked so, until
 * somebody else writes in it or it is opened again. The inbox can be on screen in between, as when
 * the chat is settled and that fails.
 */
function useHeldUnread(
  { conversation, openCount, findItem }: OpenedChat,
  storeUnread: (id: string, unread: boolean) => Promise<boolean>,
) {
  const { channelId } = conversation;
  const [held, setHeld] = useState<HeldChat | null>(null);
  const hasNews = held !== null && hasNewsSince(held, findItem(held.rowId));
  const isSameOpening =
    held !== null && held.channelId === channelId && held.openCount === openCount;
  const isHeldUnread = isSameOpening && !hasNews;
  if (held !== null && (hasNews || (openCount !== null && !isSameOpening))) setHeld(null);

  const setUnread = async (id: string, unread: boolean): Promise<boolean> => {
    const row = findItem(id);
    const isOfOpenedChat = row?.kind === "channel" && row.channelId === channelId;
    if (openCount === null || !isOfOpenedChat) return storeUnread(id, unread);
    const messageArrivedAt = readMessageArrival(row);
    const hold = unread ? { rowId: id, channelId, openCount, messageArrivedAt } : null;
    setHeld(hold);
    const ok = await storeUnread(id, unread);
    if (!ok) setHeld((current) => (current === hold ? null : current));
    return ok;
  };
  const isOpened = conversation.isOpened && !isHeldUnread;
  const isThreadOpened = conversation.isThreadOpened && !isHeldUnread;
  return { conversation: { ...conversation, isOpened, isThreadOpened }, setUnread };
}

interface ReadingOptions {
  /** The draft that its row stands for, which is read with it. */
  readonly draftId?: string | undefined;
  readonly isOnce?: boolean;
}

/**
 * Marks something read once it has been on screen in a focused window for a moment. With `isOnce`
 * that is not done again while it stays open, so that an unread mark from the person stays.
 */
export function useReadAfterDwell(
  inboxId: string | null,
  { draftId, isOnce = false }: ReadingOptions = {},
): void {
  useEffect(() => {
    if (inboxId === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pause = () => clearTimeout(timer);
    const start = () => {
      pause();
      timer = setTimeout(() => {
        if (isOnce) window.removeEventListener("focus", start);
        void callDaemonRpc("inbox.markRead", { id: inboxId, draftId }).catch(() => undefined);
      }, DWELL_MS);
    };
    if (document.hasFocus()) start();
    window.addEventListener("focus", start);
    window.addEventListener("blur", pause);
    return () => {
      pause();
      window.removeEventListener("focus", start);
      window.removeEventListener("blur", pause);
    };
  }, [inboxId, draftId, isOnce]);
}

/**
 * Marks the open item read once it has been on screen in a focused window for a moment, unless it
 * was just marked unread on purpose.
 */
function useItemReading(
  item: InboxItem | null,
  options: {
    readonly isPaused: boolean;
    readonly findItem: (id: string) => InboxItem | null | undefined;
  },
) {
  const { isPaused, findItem } = options;
  const [kept, setKept] = useState<{
    readonly id: string;
    readonly messageArrivedAt: number;
  } | null>(null);
  const isKeptUnread =
    kept !== null && item?.id === kept.id && readMessageArrival(item) <= kept.messageArrivedAt;
  if (kept !== null && !isKeptUnread) setKept(null);
  const isWaiting =
    !isPaused && item !== null && item.unread && !isFolderRow(item) && !isKeptUnread;
  const waitingId = isWaiting ? item.id : null;
  useReadAfterDwell(waitingId, { draftId: item?.draftId });

  const storeUnread = async (id: string, unread: boolean): Promise<boolean> => {
    try {
      if (unread) await callDaemonRpc("inbox.markUnread", { id });
      else await callDaemonRpc("inbox.markRead", { id, draftId: findItem(id)?.draftId });
      return true;
    } catch (err) {
      showFailure(err, "That could not be changed");
      return false;
    }
  };
  const setUnread = (id: string, unread: boolean): Promise<boolean> => {
    if (id === item?.id)
      setKept(unread ? { id, messageArrivedAt: readMessageArrival(item) } : null);
    const store = (isOn: boolean) => storeUnread(id, isOn);
    const marked = findItem(id);
    if (marked === null || marked === undefined) return store(unread);
    return changeMark(marked, { name: "unread", isOn: unread }, store);
  };
  return { setUnread };
}

/** Marks what is open read, and keeps unread what the person marked so while it stays open. */
export function useReadState(
  item: InboxItem | null,
  options: OpenedChat & { readonly isPaused: boolean },
) {
  const { setUnread } = useItemReading(item, options);
  return useHeldUnread(options, setUnread);
}
