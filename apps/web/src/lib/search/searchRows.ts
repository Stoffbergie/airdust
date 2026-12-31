import type {
  CloseSearchView,
  SearchAnswerView,
  SearchResultKind,
  SearchResultView,
} from "@airdust/contracts";

import type { BrowsedChats, ChatKind } from "./browseChats.ts";
import { putUnderChats } from "./chatRows.ts";
import { splitChats } from "./foundChats.ts";
import {
  findCommands,
  listFirstCommands,
  listNewCommands,
  listPersonCommands,
  type SearchCommand,
  type SearchCommandActions,
} from "./searchCommands.ts";

/** Something found, or the chat of a message that was. */
export interface SearchResultRow {
  readonly kind: "result";
  readonly key: string;
  readonly result: SearchResultView;
  /** Set for a message listed under its chat, by whether it is the first there. */
  readonly underChat?: "first" | "later";
  /** Whether it is a chat above a message that was found before it. Enter runs that message. */
  readonly isPassedOver?: boolean;
}

/** Opens every chat of a kind that has the typed text. */
export interface BrowseRow {
  readonly kind: "browse";
  readonly key: string;
  readonly chatKind: ChatKind;
  readonly count: number;
  readonly query: string;
}

/** A line of the search window. Its key stays the same wherever the line moves. */
export type SearchRow =
  | BrowseRow
  | SearchResultRow
  | { readonly kind: "command"; readonly key: string; readonly command: SearchCommand }
  | { readonly kind: "close"; readonly key: string; readonly close: CloseSearchView };

export interface SearchRowGroup {
  readonly heading: string;
  readonly rows: ReadonlyArray<SearchRow>;
  /** What the heading opens, when there are more than are listed. */
  readonly more?: BrowseRow | undefined;
  /** Actions Enter does not run before they are chosen, such as those for when nothing matched. */
  readonly isFallback?: boolean;
}

const KIND_HEADINGS: Record<SearchResultKind, string> = {
  mail: "Mail",
  chat: "Chats",
  event: "Events",
  note: "Notes",
  reminder: "Reminders",
  file: "Files",
  person: "People",
};

function toResultRows(results: ReadonlyArray<SearchResultView>): Array<SearchResultRow> {
  return results.map((result) => ({
    kind: "result",
    key: `${result.kind}:${result.id}`,
    result,
  }));
}

function groupCommands(heading: string, commands: ReadonlyArray<SearchCommand>): SearchRowGroup {
  const rows = commands.map((command) => ({
    kind: "command" as const,
    key: `command:${command.id}`,
    command,
  }));
  return { heading, rows };
}

function groupClose(close: ReadonlyArray<CloseSearchView>): SearchRowGroup {
  const rows = close.map((search, index) => ({
    kind: "close" as const,
    key: `close:${search.query}:${String(search.leftOut?.start ?? index)}:${String(search.leftOut?.end ?? index)}`,
    close: search,
  }));
  return { heading: "No results, but these are close", rows };
}

/** Finds the line Enter runs when none was chosen. */
export function findFirstRow(rows: ReadonlyArray<SearchRow>): SearchRow | undefined {
  return rows.find((row) => row.kind !== "result" || row.isPassedOver !== true);
}

function withoutEmpty(groups: ReadonlyArray<SearchRowGroup>): Array<SearchRowGroup> {
  return groups.filter(({ rows }) => rows.length > 0);
}

/** The lines before anything is typed. */
export function buildFirstGroups(
  recent: ReadonlyArray<SearchResultView>,
  browseRows: ReadonlyArray<SearchRow>,
  actions: SearchCommandActions,
): Array<SearchRowGroup> {
  return withoutEmpty([
    { heading: "Recent", rows: toResultRows(recent) },
    { heading: "Browse", rows: browseRows },
    groupCommands("Actions", listFirstCommands(actions)),
  ]);
}

function canOpenResult(result: SearchResultView, actions: SearchCommandActions): boolean {
  if (result.kind !== "person") return true;
  const { chatId, personId, email } = result;
  return (
    chatId !== undefined ||
    (personId !== undefined && actions.startChat !== undefined) ||
    (email !== undefined && actions.startEmail !== undefined)
  );
}

/** The lines for what is typed. Direct commands go first; keyword-only commands go below results. */
export function buildAnswerGroups(
  text: string,
  answer: SearchAnswerView | undefined,
  actions: SearchCommandActions,
  chats: BrowsedChats,
): Array<SearchRowGroup> {
  const { direct, related: allRelated } = findCommands(text, actions);
  const related = allRelated.filter(({ needsName }) => needsName !== true);
  const unnamed = allRelated.filter(({ needsName }) => needsName === true);
  const named = groupCommands("Actions", direct);
  const appleMail = { ...groupCommands("Apple Mail", unnamed), isFallback: true };
  if (answer === undefined) return withoutEmpty([named, appleMail]);
  const { groups, close, person } = answer;
  const listed = withoutEmpty(
    groups.map(({ kind, results }) => {
      const rows = toResultRows(results.filter((result) => canOpenResult(result, actions)));
      return { heading: KIND_HEADINGS[kind], rows: kind === "chat" ? putUnderChats(rows) : rows };
    }),
  );
  const found = splitChats(listed, chats, answer.nameWords ?? answer.words.join(" "));
  if (found.length === 0 && direct.length === 0 && related.length === 0) {
    const hasClose = close.length > 0;
    found.push(
      hasClose
        ? groupClose(close)
        : { ...groupCommands("No results", listNewCommands(actions)), isFallback: true },
    );
  }
  const forPerson = person === undefined ? [] : listPersonCommands(person, actions);
  return withoutEmpty([
    named,
    ...found,
    groupCommands("Actions", [...forPerson, ...related]),
    appleMail,
  ]);
}
