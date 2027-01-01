import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useHasLeftRows } from "../../window/rowNotices.ts";
import { useSingleKeyShortcuts } from "../../window/useSingleKeyShortcuts.ts";
import { SHOW_ALL, type RemindersPlace } from "../../workspace/useLibraryPlaces.ts";
import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import { ReminderListPane } from "./ReminderListPane.tsx";
import { ReminderPane } from "./ReminderPane.tsx";
import { moveToRow, readRowFocus } from "./reminderRowFocus.ts";
import {
  findNeighbourId,
  readListNames,
  readRemindersKey,
  splitReminders,
} from "./reminderRows.ts";
import type { ReminderTools } from "./reminderTools.ts";
import {
  claimJustDoneToken,
  clearJustDoneFor,
  readJustDoneId,
  subscribeJustDoneId,
  writeJustDoneId,
} from "./useReadyReply.ts";
import { type ReminderChange, useReminderChanges } from "./useReminderChanges.ts";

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
  const hasLeftRows = useHasLeftRows(readRemindersKey(place.list));
  const names = [SHOW_ALL, ...readListNames(reminders)];
  const lists = hasLeftRows && !names.includes(place.list) ? [...names, place.list] : names;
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

function nextIdState(current: string | null, id: string, isOn: boolean): string | null {
  if (isOn) return id;
  return current === id ? null : current;
}

function useTickedIds(
  selectedId: string | null,
  isMountedRef: { readonly current: boolean },
  activeIdRef: { readonly current: string | null },
) {
  const [heldId, setHeldId] = useState<string | null>(null);
  const justDoneId = useSyncExternalStore(subscribeJustDoneId, readJustDoneId);
  if (heldId !== null && selectedId !== null && selectedId !== heldId) setHeldId(null);
  useEffect(() => {
    if (justDoneId !== null && selectedId !== null && selectedId !== justDoneId) {
      writeJustDoneId(null);
    }
  }, [justDoneId, selectedId]);
  const clearAll = () => {
    setHeldId(null);
    writeJustDoneId(null);
  };
  const clearId = (id: string) => {
    setHeldId((current) => (current === id ? null : current));
    clearJustDoneFor(id);
  };
  return {
    heldId,
    justDoneId,
    setHeld: (id: string, isHeld: boolean) => setHeldId((cur) => nextIdState(cur, id, isHeld)),
    prepareJustDone: (id: string, isDone: boolean) => {
      if (!isMountedRef.current) return () => undefined;
      const activeId = activeIdRef.current;
      if (activeId !== null && activeId !== id) {
        return isDone ? () => undefined : () => clearJustDoneFor(id);
      }
      const token = claimJustDoneToken(id);
      return () => writeJustDoneId(nextIdState(readJustDoneId(), id, isDone), token);
    },
    clearAll,
    clearId,
  };
}

/** Apple Reminders: what there is to do, and the open one with its steps and its message. */
export function RemindersView(props: RemindersViewProps) {
  const { onSelectReminder: select, onChangePlace, selectedReminderId } = props;
  const isMountedRef = useIsMounted();
  const activeIdRef = useRef<string | null>(selectedReminderId);
  useEffect(() => {
    activeIdRef.current = selectedReminderId;
  }, [selectedReminderId]);
  const ticked = useTickedIds(selectedReminderId, isMountedRef, activeIdRef);
  const { reminders, change, remove } = useReminderChanges({
    reminders: props.reminders,
    tools: props.tools,
    prepareRemove: (id) => {
      const clearTicked = () => ticked.clearId(id);
      if (opened?.id !== id) return clearTicked;
      const neighbourId = findNeighbourId(rows, id);
      const before = selectedReminderId;
      return () => {
        clearTicked();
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
    onHoldInPlace: ticked.setHeld,
    prepareCompleted: ticked.prepareJustDone,
  });
  const keepInToDo = ticked.heldId ?? ticked.justDoneId;
  const keptId = keepInToDo === selectedReminderId ? keepInToDo : null;
  const list = useReminderRows({ ...props, reminders }, keptId);
  const { rows, opened, isDoneShown } = list;

  const open = (id: string) => {
    activeIdRef.current = id;
    if (id !== selectedReminderId) ticked.clearAll();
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
    if (isDoneShown && opened?.completed && opened.id !== keptId) select(null);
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
          ticked.clearAll();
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
          isJustDone={opened.id === ticked.justDoneId}
          onChange={changeAndOpen}
          onDelete={(reminder) => void remove(reminder)}
        />
      )}
    </>
  );
}
