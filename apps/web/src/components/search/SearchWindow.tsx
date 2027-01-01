import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useId,
  useMemo,
  useRef,
  useEffect,
  useState,
} from "react";

import { listBrowseRows, toBrowseKey } from "../../lib/search/browseChats.ts";
import { findPlacesOfNamesakes } from "../../lib/search/chatPlaces.ts";
import { createSearchActions, openSearchResult } from "../../lib/search/openSearchResult.ts";
import { listRecentResults } from "../../lib/search/recentResults.ts";
import type { SearchCommandActions } from "../../lib/search/searchCommands.ts";
import { buildFirstGroups, type SearchRow } from "../../lib/search/searchRows.ts";
import { findCompletion, findUnderstood } from "../../lib/search/typedText.ts";
import { useBrowsedChats } from "../../lib/search/useBrowsedChats.ts";
import { useSearchPreview } from "../../lib/search/useSearchPreview.ts";
import { useSearchRows } from "../../lib/search/useSearchRows.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { findOpenAccount } from "../../lib/useEmailDraft.ts";
import { OverlayShell } from "../ui/overlay-shell.tsx";
import { SearchHead } from "./SearchHead.tsx";
import { SearchPreviewPane } from "./SearchPreviewPane.tsx";
import { SearchResultList, toRowId } from "./SearchResultList.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

function useRowContext(ws: Workspace, text: string, words: ReadonlyArray<string>) {
  const { channels, directMessages, accounts } = ws;
  const { chats, places } = useMemo(() => {
    const all = [...channels, ...directMessages];
    return {
      chats: new Map(all.map((chat) => [chat.id, chat])),
      places: findPlacesOfNamesakes(all, accounts),
    };
  }, [channels, directMessages, accounts]);
  const clock = { nowMs: ws.nowMs, useUtc: ws.daemonMode === "local-fixtures" };
  return { text, words, clock, chats, places };
}

function SearchStatus(props: { readonly hasFailed: boolean; readonly isEmpty: boolean }) {
  if (!props.hasFailed && !props.isEmpty) return null;
  return (
    <p role="status" className="px-[22px] pb-4 text-[13.5px] text-ink-muted">
      {props.hasFailed ? "Search is not available right now." : "No results"}
    </p>
  );
}

function listFirstGroups(
  ws: Workspace,
  accountId: string | undefined,
  actions: SearchCommandActions,
) {
  const things = { ...ws, nextEvent: ws.snapshot?.nextUpcomingEvent };
  return buildFirstGroups(listRecentResults(things, accountId), listBrowseRows(ws), actions);
}

/** Enter opens the selected line, the arrows go to another one, and Tab is for the preview. */
function useListKeys(options: {
  readonly rows: Pick<ReturnType<typeof useSearchRows>, "runSelected" | "moveSelection">;
  readonly preview: ReturnType<typeof useSearchPreview>;
  readonly listRef: RefObject<HTMLDivElement | null>;
}) {
  const { rows, preview, listRef } = options;
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      rows.runSelected();
      return;
    }
    if (preview.takeKey(event)) return;
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    rows.moveSelection(step);
    window.requestAnimationFrame(() => {
      const selected = listRef.current?.querySelector('[aria-selected="true"]');
      selected?.scrollIntoView({ block: "nearest" });
    });
  };
}

/** The window with the list in it, which gets wider to have the preview beside that. */
function SearchFrame(props: {
  readonly children: ReactNode;
  /** Nothing while the preview is closed. */
  readonly pane: ReactNode;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onClose: () => void;
}) {
  const { pane } = props;
  const isWide = pane !== undefined;
  return (
    <OverlayShell
      onClose={props.onClose}
      title="Search Airdust"
      align="top"
      isInstant
      widthClass={isWide ? "w-[960px]" : "w-[640px]"}
      heightClass={isWide ? "h-[544px]" : "h-fit"}
      initialFocus={() => props.inputRef.current}
    >
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-[13] flex-col">{props.children}</div>
        {pane}
      </div>
    </OverlayShell>
  );
}

/** What is typed, which starts with the words that another search passed on once. */
function useStartingText({ searchedText, setSearchedText }: Workspace) {
  useEffect(() => () => setSearchedText(""), [setSearchedText]);
  return useState(searchedText);
}

/**
 * Finds anything in the accounts in view by who, when and kind, and starts new things. With one
 * account on screen it only looks in that one and in the chats, which no other list has all of.
 */
export function SearchWindow(props: { readonly ws: Workspace; readonly onClose: () => void }) {
  const { ws, onClose } = props;
  const [accountId] = useState(() => findOpenAccount(ws) ?? undefined);
  const [text, setText] = useStartingText(ws);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const actions = createSearchActions(ws, accountId);
  const browsed = useBrowsedChats({ chats: ws, text, revision: ws.revision });
  const leaveKind = () => {
    backToTop();
    if (browsed.kind !== undefined) rows.select(toBrowseKey(browsed.kind));
    browsed.close();
  };
  const chooseAccount = (chosenId: string | undefined) => {
    backToTop();
    browsed.chooseAccount(chosenId);
  };
  const run = (row: SearchRow) => {
    if (row.kind === "browse") {
      browsed.open(row.chatKind);
      searchFor(row.query === "" || answer?.query === text ? row.query : text);
    } else if (row.kind === "close") searchFor(row.close.query);
    else {
      onClose();
      if (row.kind === "command") row.command.run();
      else openSearchResult(ws, row.result, actions);
    }
  };
  const { groups, answer, hasFailed, ...rows } = useSearchRows({
    text,
    accountId,
    revision: ws.revision,
    listFirstGroups: () => listFirstGroups(ws, accountId, actions),
    browsedGroups: browsed.groups,
    chats: ws,
    actions,
    onRun: run,
  });
  const isAnswered = answer !== undefined || browsed.kind !== undefined;
  const preview = useSearchPreview({ ...rows, revision: ws.revision });
  const handleKeyDown = useListKeys({ rows, preview, listRef });
  const rowContext = {
    ...useRowContext(ws, answer?.query ?? text, answer?.words ?? browsed.words),
    isUnderPlace: browsed.kind === "channels",
    isPreviewOpen: preview.isOpen,
    onTogglePreview: preview.toggle,
  };
  const changeText = (next: string) => {
    setText(next);
    backToTop();
  };
  const searchFor = (next: string) => {
    changeText(next);
    inputRef.current?.focus();
  };
  const backToTop = () => {
    rows.select(undefined);
    listRef.current?.scrollTo({ top: 0 });
  };

  const pane = preview.isOpen ? (
    <SearchPreviewPane
      shown={preview.shown}
      context={rowContext}
      actions={actions}
      onOpen={(result) => run({ kind: "result", key: result.id, result })}
      onClose={onClose}
    />
  ) : undefined;
  return (
    <SearchFrame pane={pane} inputRef={inputRef} onClose={onClose}>
      <SearchHead
        text={text}
        account={ws.accounts.find(({ id }) => id === accountId)}
        browsed={browsed}
        onLeaveKind={leaveKind}
        onChooseAccount={chooseAccount}
        understood={findUnderstood(text, answer)}
        completion={findCompletion(text, answer)}
        inputRef={inputRef}
        listId={listId}
        keyHint={preview.hint}
        selectedId={toRowId(listId, rows.selected?.key)}
        onChangeText={changeText}
        onKeyDown={handleKeyDown}
      />
      <SearchStatus hasFailed={hasFailed} isEmpty={isAnswered && groups.length === 0} />
      <SearchResultList
        key={`${browsed.kind ?? ""}:${browsed.accountId ?? ""}`}
        listId={listId}
        listRef={listRef}
        groups={groups}
        context={rowContext}
        selectedKey={rows.selected?.key}
        onSelect={rows.select}
        onRun={run}
      />
    </SearchFrame>
  );
}
