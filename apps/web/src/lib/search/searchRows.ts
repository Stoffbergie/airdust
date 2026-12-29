import type {
  CloseSearchView,
  SearchAnswerView,
  SearchResultKind,
  SearchResultView,
} from "@airdust/contracts";

import {
  findCommands,
  listFirstCommands,
  listNewCommands,
  listPersonCommands,
  type SearchCommand,
  type SearchCommandActions,
} from "./searchCommands.ts";

/** A line of the search window. Its key stays the same wherever the line moves. */
export type SearchRow =
  | { readonly kind: "result"; readonly key: string; readonly result: SearchResultView }
  | { readonly kind: "command"; readonly key: string; readonly command: SearchCommand }
  | { readonly kind: "close"; readonly key: string; readonly close: CloseSearchView };

export interface SearchRowGroup {
  readonly heading: string;
  readonly rows: ReadonlyArray<SearchRow>;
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

function groupResults(heading: string, results: ReadonlyArray<SearchResultView>): SearchRowGroup {
  const rows = results.map((result) => ({
    kind: "result" as const,
    key: `${result.kind}:${result.id}`,
    result,
  }));
  return { heading, rows };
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

function withoutEmpty(groups: ReadonlyArray<SearchRowGroup>): Array<SearchRowGroup> {
  return groups.filter(({ rows }) => rows.length > 0);
}

/** The lines before anything is typed. */
export function buildFirstGroups(
  recent: ReadonlyArray<SearchResultView>,
  actions: SearchCommandActions,
): Array<SearchRowGroup> {
  return withoutEmpty([
    groupResults("Recent", recent),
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
): Array<SearchRowGroup> {
  const { direct, related: allRelated } = findCommands(text, actions);
  const related = allRelated.filter(({ needsName }) => needsName !== true);
  const unnamed = allRelated.filter(({ needsName }) => needsName === true);
  const named = groupCommands("Actions", direct);
  const appleMail = { ...groupCommands("Apple Mail", unnamed), isFallback: true };
  if (answer === undefined) return withoutEmpty([named, appleMail]);
  const { groups, close, person } = answer;
  const found = withoutEmpty(
    groups.map(({ kind, results }) =>
      groupResults(
        KIND_HEADINGS[kind],
        results.filter((result) => canOpenResult(result, actions)),
      ),
    ),
  );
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
