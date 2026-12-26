import { type Dispatch, type SetStateAction, useEffect, useMemo, useRef, useState } from "react";

import { moveToRow, readRowFocus } from "../lib/reminderRowFocus.ts";
import { findNeighbourId, readListNames, splitReminders } from "../lib/reminderRows.ts";
import type { ReminderTools } from "../lib/reminderTools.ts";
import { SHOW_ALL, type RemindersPlace } from "../lib/useLibraryPlaces.ts";
import { type ReminderChange, useReminderChanges } from "../lib/useReminderChanges.ts";
import { useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ReminderListPane } from "./ReminderListPane.tsx";
import { ReminderPane } from "./ReminderPane.tsx";

interface RemindersViewProps {
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly tools: ReminderTools;
  readonly place: RemindersPlace;
  readonly onChangePlace: (patch: Partial<RemindersPlace>) => void;
  readonly selectedReminderId: string | null;
  readonly onSelectReminder: Dispatch<SetStateAction<string | null>>;
  readonly areShortcutsOff: boolean;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function useReminderRows(props: RemindersViewProps, justDoneId: string | null) {
  const { place, reminders } = props;
  const lists = [SHOW_ALL, ...readListNames(reminders)];
  const pickedList = lists.includes(place.list) ? place.list : SHOW_ALL;
  const { toDo, done } = useMemo(() => {
    const isPicked = ({ listName }: ReminderSummaryView) =>
      pickedList === SHOW_ALL || listName === pickedList;
    return splitReminders(reminders.filter(isPicked), justDoneId);
  }, [reminders, pickedList, justDoneId]);
  const isDoneOpened = done.some(({ id }) => id === props.selectedReminderId);
  const isDoneShown = place.showCompleted || isDoneOpened;
  const rows = isDoneShown ? [...toDo, ...done] : toDo;
  const opened = rows.find(({ id }) => id === props.selectedReminderId) ?? rows[0];
  return { lists, pickedList, toDo, done, isDoneShown, rows, opened };
}

function useIsMounted() {
  const ref = useRef(true);
  useEffect(() => {
    ref.current = true;
    return () => {
      ref.current = false;
    };
  }, []);
  return ref;
}

/** Apple Reminders: what there is to do, and the open one with its steps and its message. */
export function RemindersView(props: RemindersViewProps) {
  const { onSelectReminder: select, onChangePlace, selectedReminderId } = props;
  const [justDoneId, setJustDoneId] = useState<string | null>(null);
  const isMountedRef = useIsMounted();
  const { reminders, change, remove } = useReminderChanges({
    reminders: props.reminders,
    tools: props.tools,
    prepareRemove: (id) => {
      if (opened?.id !== id) return () => undefined;
      const neighbourId = findNeighbourId(rows, id);
      const before = selectedReminderId;
      return () => {
        select((current) => (current === before ? neighbourId : current));
      };
    },
    prepareRestore: () => {
      if (!isMountedRef.current) return () => undefined;
      const before = selectedReminderId;
      return (id) => {
        if (!isMountedRef.current) return;
        select((current) => (current === before ? id : current));
      };
    },
    onCompleted: (id, isCompleted) => {
      setJustDoneId((current) => {
        if (isCompleted) return id;
        return current === id ? null : current;
      });
    },
  });
  const list = useReminderRows(
    { ...props, reminders },
    justDoneId === selectedReminderId ? justDoneId : null,
  );
  const { rows, opened, isDoneShown } = list;

  const open = (id: string) => {
    if (id !== selectedReminderId) setJustDoneId(null);
    select(id);
  };
  const changeAndOpen = (reminder: ReminderSummaryView, asked: ReminderChange) => {
    if (!("completed" in asked)) {
      select((current) => (current === selectedReminderId ? reminder.id : current));
    } else {
      open(reminder.id);
    }
    void change(reminder, asked);
  };
  const toggleDone = () => {
    if (isDoneShown && opened?.completed && opened.id !== justDoneId) select(null);
    onChangePlace({ showCompleted: !isDoneShown });
  };
  const step = (distance: number) => () => {
    const fromId = readRowFocus(document.activeElement)?.rowId ?? opened?.id;
    const next = rows[rows.findIndex(({ id }) => id === fromId) + distance];
    if (next !== undefined) moveToRow(next.id, () => open(next.id));
  };
  useSingleKeyShortcuts(!props.areShortcutsOff, {
    j: step(1),
    arrowdown: step(1),
    k: step(-1),
    arrowup: step(-1),
  });

  return (
    <>
      <ReminderListPane
        lists={list.lists}
        pickedList={list.pickedList}
        toDo={list.toDo}
        done={list.done}
        isDoneShown={isDoneShown}
        openId={opened?.id}
        clock={props.tools.clock}
        onPickList={(name) => {
          setJustDoneId(null);
          onChangePlace({ list: name });
        }}
        onToggleDone={toggleDone}
        onOpen={open}
        onTick={(reminder, completed) => changeAndOpen(reminder, { completed })}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      {opened === undefined ? (
        <main className="airdust-sheet-canvas" />
      ) : (
        <ReminderPane
          reminder={opened}
          listName={list.lists.length > 2 ? opened.listName : undefined}
          tools={props.tools}
          onChange={changeAndOpen}
          onDelete={(reminder) => void remove(reminder)}
        />
      )}
    </>
  );
}
