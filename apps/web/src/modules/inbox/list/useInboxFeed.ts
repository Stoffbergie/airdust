import { useEffect, useMemo, useRef, useState } from "react";

import type { WorkspaceSnapshot } from "@airdust/contracts";
import { timeOnDay } from "@airdust/shared/inbox/inboxTime";

import type { useWorkspaceUiState } from "../../../workspace/useWorkspaceUiState.ts";
import {
  type deriveSnapshotSlices,
  resolveOpenedSelection,
} from "../../../workspace/workspaceSlices.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { findOpenRequest } from "../../agents/accessRequests.ts";
import { useDraftFailureEnd } from "../../agents/drafts/draftFailures.ts";
import { arrangeChats, isSettledChat, landSettled } from "../../chat/list/chatList.ts";
import { useMailFolder } from "../../mail/folders/useMailFolder.ts";
import { joinDraftRows, placeDraftRow } from "../../writing/drafts/chatDrafts.ts";
import { isPutAway, orderForDisplay } from "../inboxItems.ts";
import { noteLoadedItems } from "../inboxMarks.ts";
import { useOpenedItemLoader } from "../useOpenedItemLoader.ts";
import { useOpenInboxThread } from "../useOpenInboxThread.ts";

/** Where an item that leaves goes: among the settled chats below, or out of the list. */
export type LeavesTo = "settled" | "elsewhere";

const NOTHING_LEAVING: ReadonlyMap<string, LeavesTo> = new Map();

interface OpenedPlace {
  readonly listKey: string;
  readonly id: string;
  readonly index: number;
  /** The draft that its row stood for, also when the row went on to another thread since. */
  readonly draftId: string | undefined;
  /** What it was opened as, before a draft that is still open got a row of its own. */
  readonly openedAs: string;
}

interface ListedItems {
  readonly items: ReadonlyArray<InboxItem>;
  /** Those of them that open by themselves. */
  readonly nextItems: ReadonlyArray<InboxItem>;
}

/** Undoes or confirms an item having left the list before the daemon answered. */
export interface LeavingItem {
  readonly putBack: () => void;
  readonly finish: () => void;
}

/** Finds what to open among the rows that open by themselves, from the place of what was open. */
function findOpenItem(
  { items, nextItems }: ListedItems,
  opened: OpenedPlace | null,
  listKey: string,
): InboxItem | null {
  if (opened === null || opened.listKey !== listKey) return nextItems[0] ?? null;
  const canOpen = new Set(nextItems);
  return (
    nextItems.find((item) => item.id === opened.id) ??
    nextItems.find((item) => item.id === opened.draftId) ??
    items.slice(opened.index).find((item) => canOpen.has(item)) ??
    nextItems.at(-1) ??
    null
  );
}

function findNeighbourId(items: ReadonlyArray<InboxItem>, id: string): string | null {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return items[0]?.id ?? null;
  return (items[index + 1] ?? items[index - 1])?.id ?? null;
}

function findRowOfChat(items: ReadonlyArray<InboxItem>, channelId: string): InboxItem | undefined {
  return items.find((item) => item.kind === "channel" && item.channelId === channelId);
}

interface OpenList {
  readonly items: ReadonlyArray<InboxItem>;
  readonly openId: string | undefined;
  readonly inspectedId: string | null;
}

function useLeavingItems(ui: ReturnType<typeof useWorkspaceUiState>) {
  const [leavingIds, setLeavingIds] = useState(NOTHING_LEAVING);
  const latestSelectedId = useRef(ui.selectedInboxId);
  useEffect(() => {
    latestSelectedId.current = ui.selectedInboxId;
  }, [ui.selectedInboxId]);
  const finish = (id: string) =>
    setLeavingIds((prev) => new Map([...prev].filter(([entry]) => entry !== id)));
  const leaveList = (id: string, list: OpenList, to: LeavesTo): LeavingItem => {
    const neighbourId = findNeighbourId(list.items, id);
    const openedFromId = list.openId === id ? list.inspectedId : id;
    if (list.openId === id) ui.countOpening();
    setLeavingIds((prev) => new Map([...prev, [id, to]]));
    ui.setInspectedHistoryId((prev) => (prev === openedFromId ? null : prev));
    ui.setSelectedInboxId((prev) => (prev === id ? neighbourId : prev));
    return {
      finish: () => finish(id),
      putBack: () => {
        finish(id);
        if (list.openId !== id || latestSelectedId.current !== neighbourId) return;
        ui.setInspectedHistoryId((prev) => prev ?? openedFromId);
        ui.setSelectedInboxId(id);
      },
    };
  };
  /**
   * Settling the chat that was opened from the search goes back to the list: to the next row, or to
   * what was open there when a filter hides the row. When it fails the chat opens again as it was,
   * unless something else was opened since.
   */
  const leaveOpenedChat = (id: string, list: OpenList, to: LeavesTo): LeavingItem => {
    const isListed = list.items.some((item) => item.id === id);
    ui.setSection("inbox");
    if (isListed) {
      ui.setInspectedHistoryId(null);
      ui.setSelectedInboxId(id);
    }
    const openList = isListed ? { ...list, openId: id, inspectedId: null } : list;
    const leaving = leaveList(id, openList, to);
    const hasOpenedOther = ui.watchOpenings();
    return {
      finish: leaving.finish,
      putBack: () => {
        leaving.finish();
        if (hasOpenedOther()) return;
        ui.setSelectedInboxId(list.openId ?? null);
        ui.setInspectedHistoryId(list.inspectedId);
        ui.reopenChat(ui.activeThreadParentId, ui.focusedChatMessage);
      },
    };
  };
  return { leavingIds, leaveList, leaveOpenedChat };
}

/** Names the list that is open by the account or folder it shows. */
function describeList(ui: ReturnType<typeof useWorkspaceUiState>): string {
  const folder = ui.activeMailFolder;
  if (folder === null) return `inbox:${ui.accountFilter ?? ""}`;
  return `${folder.role}:${folder.accountId ?? ""}:${folder.folderId ?? ""}`;
}

const isSamePlace = (a: OpenedPlace, b: OpenedPlace) =>
  a.listKey === b.listKey && a.id === b.id && a.index === b.index && a.draftId === b.draftId;

/** Remembers the open item and its place in the list, so the list can change around it. */
function useOpenedPlace(ui: ReturnType<typeof useWorkspaceUiState>, listed: ListedItems) {
  const { items } = listed;
  const [opened, setOpened] = useState<OpenedPlace | null>(null);
  const listKey = describeList(ui);
  const findOpenedAs = (id: string) => {
    if (opened === null) return id;
    const hasLeft = !items.some((item) => item.id === opened.id);
    const isStillOpen = id === opened.id || (hasLeft && id === opened.draftId);
    return isStillOpen ? opened.openedAs : id;
  };
  const remember = (item: InboxItem) => {
    const { id } = item;
    const draftId = item.draftId ?? (opened?.id === id ? opened.draftId : undefined);
    if (ui.selectedInboxId !== id) ui.setSelectedInboxId(id);
    const index = items.findIndex((other) => other.id === id);
    if (index < 0) return;
    const place = { listKey, id, index, draftId, openedAs: findOpenedAs(id) };
    if (opened !== null && isSamePlace(opened, place)) return;
    setOpened(place);
  };
  return { fallback: findOpenItem(listed, opened, listKey), findOpenedAs, remember };
}

function useOpenItem(
  ui: ReturnType<typeof useWorkspaceUiState>,
  options: ListedItems & {
    readonly slices: ReturnType<typeof deriveSnapshotSlices>;
    readonly revision: number;
    readonly isCovered: boolean;
  },
) {
  const { slices, items, revision, isCovered } = options;
  const { fallback, findOpenedAs, remember } = useOpenedPlace(ui, options);
  const opened = useOpenedItemLoader(ui.inspectedHistoryId, revision);
  const openId = opened?.item?.id ?? ui.selectedInboxId;
  const listed = items.find((item) => item.id === openId || item.draftId === openId);
  if (isCovered) return { selectedInboxItem: null, selectedKnowledgeItem: null, openedAs: "" };
  const isBackInList =
    listed !== undefined &&
    [listed.id, listed.draftId].includes(ui.inspectedHistoryId ?? "") &&
    listed.triageState === opened?.item?.triageState;
  if (isBackInList) ui.setInspectedHistoryId(null);
  const selection =
    listed === undefined && ui.inspectedHistoryId !== null
      ? resolveOpenedSelection(slices, ui.inspectedHistoryId, opened)
      : { selectedInboxItem: listed ?? fallback, selectedKnowledgeItem: null };
  const { selectedInboxItem: item } = selection;
  if (item !== null) remember(item);
  return { ...selection, openedAs: item === null ? "" : findOpenedAs(item.id) };
}

/** What the open list has: the chats with what is new, or a mail folder. */
function useListedItems(
  slices: ReturnType<typeof deriveSnapshotSlices>,
  leavingIds: ReadonlyMap<string, LeavesTo>,
  folderItems: ReadonlyArray<InboxItem> | undefined,
): ReadonlyArray<InboxItem> {
  const { visibleInboxItems, visibleSettledChats, daemonMode, nowMs } = slices;
  const useUtc = daemonMode === "local-fixtures";
  const endOfTodayMs = timeOnDay(nowMs, { dayOffset: 1 }, useUtc) - 1;
  const chats = useMemo(() => {
    const clock = { nowMs: endOfTodayMs, useUtc };
    const isSettling = (id: string) => leavingIds.get(id) === "settled";
    const { open, settled } = landSettled(visibleInboxItems, visibleSettledChats, {
      isSettling,
      clock,
    });
    return arrangeChats(open, settled, clock);
  }, [visibleInboxItems, visibleSettledChats, leavingIds, endOfTodayMs, useUtc]);
  return folderItems ?? chats;
}

/** The rows of the open list, without what is on its way out. */
function useVisibleItems(
  listed: ReadonlyArray<InboxItem>,
  options: {
    readonly slices: ReturnType<typeof deriveSnapshotSlices>;
    readonly leavingIds: ReadonlyMap<string, LeavesTo>;
    readonly selectedId: string | null;
  },
) {
  const { slices, leavingIds, selectedId } = options;
  const [openDraftId, setOpenDraftId] = useState<string | null>(null);
  const openIds = useMemo(
    () => new Set(slices.inboxItems.map((item) => item.id)),
    [slices.inboxItems],
  );
  const items = useMemo(() => {
    const isStaying = (item: InboxItem) => {
      const leavesTo = leavingIds.get(item.id);
      if (leavesTo !== undefined) return leavesTo === "settled" && isSettledChat(item);
      const hasComeBack = isPutAway(item) && openIds.has(item.id);
      return !hasComeBack;
    };
    const staying = listed.filter(isStaying);
    return orderForDisplay(
      joinDraftRows(
        staying.map((item) => placeDraftRow(item, slices.drafts)),
        openDraftId,
      ),
    );
  }, [listed, leavingIds, openIds, slices.drafts, openDraftId]);
  const isOpenDraft = items.some(({ id, kind }) => id === selectedId && kind === "agent");
  const nextDraftId = isOpenDraft ? selectedId : null;
  if (nextDraftId !== openDraftId) setOpenDraftId(nextDraftId);
  return items;
}

/** The rows that open by themselves. What is settled among the chats has to be picked. */
function useNextItems(items: ReadonlyArray<InboxItem>, isChats: boolean) {
  return useMemo(
    () => (isChats ? items.filter((item) => !isPutAway(item)) : items),
    [items, isChats],
  );
}

/** Lets the marks that were put on items meanwhile know what the loaded ones say. */
function useNotedItems(
  open: ReadonlyArray<InboxItem>,
  listed: ReadonlyArray<InboxItem>,
  openItem: InboxItem | null,
): void {
  useEffect(() => {
    noteLoadedItems([...open, ...listed, ...(openItem === null ? [] : [openItem])]);
  }, [open, listed, openItem]);
}

/**
 * Works out which items the list shows and which one is open. The open item stays open while mail
 * arrives around it, and when it leaves the list the one that takes its place opens. Nothing is
 * open while something that is not in the list covers it, such as a request of an agent.
 */
export function useInboxFeed(
  ui: ReturnType<typeof useWorkspaceUiState>,
  slices: ReturnType<typeof deriveSnapshotSlices>,
  snapshot: WorkspaceSnapshot | null,
  revision: number,
) {
  const folder = ui.activeMailFolder;
  const mailFolder = useMailFolder(folder, revision);
  useDraftFailureEnd(slices.drafts);
  const { leavingIds, leaveList, leaveOpenedChat } = useLeavingItems(ui);
  const listed = useListedItems(slices, leavingIds, folder === null ? undefined : mailFolder.items);
  const visibleInboxItems = useVisibleItems(listed, {
    slices,
    leavingIds,
    selectedId: ui.selectedInboxId,
  });
  const nextItems = useNextItems(visibleInboxItems, folder === null);
  const { selectedInboxItem, selectedKnowledgeItem, openedAs } = useOpenItem(ui, {
    slices,
    items: visibleInboxItems,
    nextItems,
    revision,
    isCovered: findOpenRequest(snapshot, ui) !== undefined,
  });
  const placedItem = useMemo(
    () => selectedInboxItem && placeDraftRow(selectedInboxItem, slices.drafts),
    [selectedInboxItem, slices.drafts],
  );
  const { openItem, ...openThread } = useOpenInboxThread(placedItem, openedAs);
  /** The row of a chat: the one in the list on screen, or one that a filter leaves out. */
  const findChatRow = (channelId: string) => {
    const staying = slices.inboxItems.filter((item) => !leavingIds.has(item.id));
    return findRowOfChat([...visibleInboxItems, ...staying], channelId);
  };
  useNotedItems(slices.inboxItems, listed, openItem);

  return {
    mailFolder: folder === null ? undefined : mailFolder,
    visibleInboxItems,
    inboxListKey: describeList(ui),
    selectedInboxItem: openItem,
    selectedKnowledgeItem,
    openedAs,
    ...openThread,
    findChatRow,
    listActions: {
      findItem: (id: string) =>
        [...visibleInboxItems, ...slices.inboxItems, openItem].find((item) => item?.id === id),
      leavesWhenRestored: (id: string) =>
        folder !== null && visibleInboxItems.some((item) => item.id === id),
      leaveList: (id: string, to: LeavesTo) => {
        const isOpenedChat = ui.section === "chats" && findChatRow(ui.activeChannelId)?.id === id;
        const list = {
          items: nextItems,
          openId: selectedInboxItem?.id,
          inspectedId: ui.inspectedHistoryId,
        };
        return isOpenedChat ? leaveOpenedChat(id, list, to) : leaveList(id, list, to);
      },
    },
  };
}
