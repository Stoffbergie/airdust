import { type RefObject, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { showPicked, useKeptScroll } from "../../ui/behaviour/useKeptScroll.ts";
import { useRowsInView } from "../../ui/behaviour/useRowsInView.ts";
import { useSteadyCallback } from "../../ui/behaviour/useSteadyCallback.ts";
import { HoverGlide } from "../../ui/hover-glide.tsx";
import { ROW_GAP, WindowedRows } from "../../ui/windowed-rows.tsx";
import { ListHeaderBar } from "../../window/ListHeaderBar.tsx";
import { PlainNoticeRow } from "../../window/PlainNoticeRow.tsx";
import { RowNoticeNews } from "../../window/RowNoticeNews.tsx";
import { useRowNotices } from "../../window/rowNotices.ts";
import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import { describeReminder, type ShownClock } from "./reminderLabels.ts";
import { REMINDER_ROW_HEIGHT, ReminderRow } from "./ReminderRow.tsx";
import { focusRow, readRowFocus, type RowFocus, showRow } from "./reminderRowFocus.ts";
import { readRemindersKey } from "./reminderRows.ts";

interface ReminderListPaneProps {
  /** The names of the lists to choose from, with the one for all of them first. */
  readonly lists: ReadonlyArray<string>;
  readonly pickedList: string;
  readonly toDo: ReadonlyArray<ReminderSummaryView>;
  readonly done: ReadonlyArray<ReminderSummaryView>;
  readonly isDoneShown: boolean;
  readonly openId: string | undefined;
  readonly clock: ShownClock;
  readonly onPickList: (list: string) => void;
  readonly onToggleDone: () => void;
  readonly onOpen: (reminderId: string) => void;
  readonly onTick: (reminder: ReminderSummaryView, isDone: boolean) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function ListChoice(props: Pick<ReminderListPaneProps, "lists" | "pickedList" | "onPickList">) {
  return (
    <div ref={showPicked} className="flex shrink-0 gap-1 overflow-x-auto px-3 pt-2 pb-1">
      {props.lists.map((name) => (
        <button
          key={name}
          type="button"
          aria-current={props.pickedList === name}
          onClick={() => props.onPickList(name)}
          className={`shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-[12.5px] leading-[18px] font-medium ${
            props.pickedList === name
              ? "bg-surface-selected text-ink"
              : "text-ink-muted hover:bg-surface-hover hover:text-ink"
          }`}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

const LIST_PADDING = 4;
const NOTHING_HEIGHT = 37;
const DONE_BUTTON_SPACE = 42;

/** Where the done reminders start, in pixels from the top of the list. */
function measureDoneTop(toDoCount: number): number {
  const toDoHeight = toDoCount * (REMINDER_ROW_HEIGHT + ROW_GAP) - ROW_GAP;
  return LIST_PADDING + (toDoCount === 0 ? NOTHING_HEIGHT : toDoHeight) + DONE_BUTTON_SPACE;
}

function useReminderScroll({
  toDo,
  done,
  isDoneShown,
}: Pick<ReminderListPaneProps, "toDo" | "done" | "isDoneShown">) {
  const listRef = useRef<HTMLDivElement>(null);
  const keepScroll = useKeptScroll("reminders", (reminderId) => {
    const rowStep = REMINDER_ROW_HEIGHT + ROW_GAP;
    const toDoIndex = toDo.findIndex(({ id }) => id === reminderId);
    if (toDoIndex !== -1) return LIST_PADDING + toDoIndex * rowStep;
    const doneIndex = isDoneShown ? done.findIndex(({ id }) => id === reminderId) : -1;
    return doneIndex === -1 ? undefined : measureDoneTop(toDo.length) + doneIndex * rowStep;
  });
  const attachList = useCallback(
    (list: HTMLDivElement) => {
      listRef.current = list;
      return keepScroll(list);
    },
    [keepScroll],
  );
  return { listRef, attachList, inView: useRowsInView(listRef) };
}

/**
 * Remembers what has focus, and gives it back when its row moves to the other group. The list
 * follows someone who uses the keyboard and stays put for someone who uses the mouse.
 */
function useRowFocus(listRef: RefObject<HTMLDivElement | null>) {
  const [focused, setFocused] = useState<RowFocus>();
  useLayoutEffect(() => {
    if (focused === undefined || document.activeElement !== document.body) return;
    const list = listRef.current;
    if (list === null) return;
    const part = focusRow(list, focused);
    if (part?.matches(":focus-visible")) showRow(list, focused.rowId);
  });
  return { focused, setFocused };
}

interface GroupedReminder extends ReminderSummaryView {
  readonly group: "to do" | "done";
}

/** The reminders of both groups, with the ones just deleted still in their place. */
function useReminderNotices({ toDo, done, isDoneShown, pickedList }: ReminderListPaneProps) {
  const listed = useMemo(
    () => [
      ...toDo.map((reminder): GroupedReminder => ({ ...reminder, group: "to do" })),
      ...(isDoneShown ? done : []).map((reminder): GroupedReminder => ({
        ...reminder,
        group: "done",
      })),
    ],
    [toDo, done, isDoneShown],
  );
  const { rows, noticeById } = useRowNotices(readRemindersKey(pickedList), listed);
  return useMemo(
    () => ({
      toDo: rows.filter(({ group }) => group === "to do"),
      done: isDoneShown ? rows.filter(({ group }) => group === "done") : done,
      noticeById,
    }),
    [rows, noticeById, done, isDoneShown],
  );
}

/** The reminders to do, with the ones that are done under a button. */
export function ReminderListPane(props: ReminderListPaneProps) {
  const { isDoneShown } = props;
  const { toDo, done, noticeById } = useReminderNotices(props);
  const { listRef, attachList, inView } = useReminderScroll({ toDo, done, isDoneShown });
  const { focused, setFocused } = useRowFocus(listRef);
  const openRow = useSteadyCallback(props.onOpen);
  const tickRow = useSteadyCallback(props.onTick);
  const renderRows = (reminders: ReadonlyArray<ReminderSummaryView>, top: number) => {
    const openIndex = reminders.findIndex(({ id }) => id === props.openId);
    const focusedIndex = reminders.findIndex(({ id }) => id === focused?.rowId);
    return (
      <WindowedRows
        count={reminders.length}
        rowHeight={REMINDER_ROW_HEIGHT}
        top={top}
        inView={inView}
        kept={[openIndex - 1, openIndex, openIndex + 1, focusedIndex]}
      >
        {(index) => {
          const reminder = reminders[index]!;
          const notice = noticeById.get(reminder.id);
          if (notice !== undefined) return <PlainNoticeRow key={reminder.id} notice={notice} />;
          return (
            <ReminderRow
              key={reminder.id}
              reminder={reminder}
              isOpen={reminder.id === props.openId}
              detail={describeReminder(reminder, props.clock)}
              onOpen={openRow}
              onTick={tickRow}
            />
          );
        }}
      </WindowedRows>
    );
  };
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar
        title="Reminders"
        page={readRemindersKey(props.pickedList)}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      <RowNoticeNews noticeById={noticeById} />
      {props.lists.length > 2 && <ListChoice {...props} />}
      <div
        ref={attachList}
        onFocus={(event) => setFocused(readRowFocus(event.target))}
        onBlur={() => setFocused(undefined)}
        className="relative isolate flex flex-1 flex-col overflow-y-auto px-2 py-1"
      >
        <HoverGlide rows="[data-row-id]" className="rounded-[9px] bg-surface-hover" />
        {renderRows(toDo, LIST_PADDING)}
        {toDo.length === 0 && (
          <p className="px-3 py-[9px] text-[13px] leading-[19px] text-ink-muted">Nothing to do</p>
        )}
        {done.length > 0 && (
          <button
            type="button"
            aria-expanded={isDoneShown}
            onClick={props.onToggleDone}
            className="mt-2.5 mb-1 ml-1 h-7 shrink-0 cursor-pointer self-start rounded-[7px] px-2 text-[12.5px] leading-[18px] font-medium text-ink-muted hover:text-ink"
          >
            {isDoneShown ? "Hide completed" : "Show completed"}
          </button>
        )}
        {isDoneShown && renderRows(done, measureDoneTop(toDo.length))}
      </div>
    </section>
  );
}
