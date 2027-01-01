import { useRef, useState } from "react";

import type { SearchAnswerView } from "@airdust/contracts";

import type { BrowsedChats } from "./browseChats.ts";
import { findCommands, type SearchCommandActions } from "./searchCommands.ts";
import {
  buildAnswerGroups,
  findFirstRow,
  type SearchRow,
  type SearchRowGroup,
} from "./searchRows.ts";
import { useSearchAnswer } from "./useSearchAnswer.ts";

function listRows(groups: ReadonlyArray<SearchRowGroup>): Array<SearchRow> {
  return groups.flatMap(({ rows, more }) => (more === undefined ? rows : [more, ...rows]));
}

function nextSelectionIndex(activeIndex: number, step: number, count: number): number {
  if (activeIndex < 0) return step > 0 ? 0 : count - 1;
  return (activeIndex + step + count) % count;
}

function listNeighbours(rows: ReadonlyArray<SearchRow>, row: SearchRow | undefined) {
  if (row === undefined) return [];
  const index = rows.indexOf(row);
  return [1, -1].flatMap((step) => rows[nextSelectionIndex(index, step, rows.length)] ?? []);
}

interface SearchRowsOptions {
  readonly text: string;
  readonly accountId: string | undefined;
  readonly revision: number;
  /** Reads what to offer before anything is typed, which nobody waits for while typing. */
  readonly listFirstGroups: () => ReadonlyArray<SearchRowGroup>;
  /** Shown instead while the chats of one kind are open. */
  readonly browsedGroups: ReadonlyArray<SearchRowGroup> | undefined;
  /** The chats that are listed by name with what was found. */
  readonly chats: BrowsedChats;
  readonly actions: SearchCommandActions;
  readonly onRun: (row: SearchRow) => void;
}

/**
 * The lines for what is typed and the selected one, which stays selected wherever it moves. Enter
 * right after typing waits for the reply, unless a line was chosen or the text names a command.
 */
export function useSearchRows(options: SearchRowsOptions) {
  const { listFirstGroups, browsedGroups, actions, onRun } = options;
  const text = browsedGroups === undefined ? options.text : "";
  const buildTyped = (answer: SearchAnswerView | undefined) =>
    buildAnswerGroups(text, answer, actions, options.chats);
  const [selectedKey, setSelectedKey] = useState<string>();
  const isEnterWaiting = useRef(false);
  const reply = useSearchAnswer({
    text,
    accountId: options.accountId,
    revision: options.revision,
    onReply: ({ answer }) => {
      const first = findFirstRow(buildTyped(answer).flatMap((group) => group.rows));
      if (isEnterWaiting.current && (first?.kind === "result" || first?.kind === "close")) {
        onRun(first);
      }
      isEnterWaiting.current = false;
    },
  });
  const typedGroups = buildTyped(reply?.answer);
  const showsTyped = text.trim() !== "" && (reply !== undefined || typedGroups.length > 0);
  const groups = browsedGroups ?? (showsTyped ? typedGroups : listFirstGroups());
  const rows = listRows(groups);
  const keptIndex = rows.findIndex(({ key }) => key === selectedKey);
  const defaultRow = findFirstRow(groups.find((group) => group.isFallback !== true)?.rows ?? []);
  const selected = keptIndex >= 0 ? rows[keptIndex] : defaultRow;

  const select = (key: string | undefined) => {
    isEnterWaiting.current = false;
    setSelectedKey(key);
  };
  return {
    groups,
    answer: reply?.answer,
    hasFailed: reply !== undefined && reply.answer === undefined,
    selected,
    /** The lines the arrow keys go to from the selected one. */
    nearby: listNeighbours(rows, selected),
    select,
    moveSelection: (step: number) => {
      if (rows.length === 0) return;
      const activeIndex = selected === undefined ? -1 : rows.indexOf(selected);
      select(rows[nextSelectionIndex(activeIndex, step, rows.length)]?.key);
    },
    runSelected: () => {
      const isSearching = text.trim() !== "" && reply?.text !== text;
      const isNamedCommand =
        selected?.kind === "command" &&
        findCommands(text, actions).direct.some((command) => command.id === selected.command.id);
      const isChosen = showsTyped && (keptIndex >= 0 || isNamedCommand);
      if (isSearching && !isChosen) isEnterWaiting.current = true;
      else if (selected !== undefined) onRun(selected);
    },
  };
}
