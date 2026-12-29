import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { findPlacesOfNamesakes } from "../../lib/search/chatPlaces.ts";
import { createSearchActions, openSearchResult } from "../../lib/search/openSearchResult.ts";
import { listRecentResults } from "../../lib/search/recentResults.ts";
import type { SearchRow } from "../../lib/search/searchRows.ts";
import { findCompletion, findUnderstood } from "../../lib/search/typedText.ts";
import { useSearchPreview } from "../../lib/search/useSearchPreview.ts";
import { useSearchRows } from "../../lib/search/useSearchRows.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { findOpenAccount } from "../../lib/useEmailDraft.ts";
import { OverlayShell } from "../ui/overlay-shell.tsx";
import { SearchField } from "./SearchField.tsx";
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

/**
 * Finds anything in the accounts in view by who, when and kind, and starts new things. With one
 * account on screen it only looks in that one and in the chats, which no other list has all of.
 */
export function SearchWindow(props: { readonly ws: Workspace; readonly onClose: () => void }) {
  const { ws, onClose } = props;
  const [accountId] = useState(() => findOpenAccount(ws) ?? undefined);
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const account = ws.accounts.find(({ id }) => id === accountId);

  const actions = createSearchActions(ws, accountId);
  const run = (row: SearchRow) => {
    if (row.kind === "close") {
      changeText(row.close.query);
      inputRef.current?.focus();
      return;
    }
    onClose();
    if (row.kind === "command") row.command.run();
    else openSearchResult(ws, row.result, actions);
  };
  const { groups, answer, hasFailed, ...rows } = useSearchRows({
    text,
    accountId,
    revision: ws.revision,
    listRecent: () =>
      listRecentResults({ ...ws, nextEvent: ws.snapshot?.nextUpcomingEvent }, accountId),
    actions,
    onRun: run,
  });
  const preview = useSearchPreview({ ...rows, revision: ws.revision });
  const rowContext = {
    ...useRowContext(ws, answer?.query ?? text, answer?.words ?? []),
    isPreviewOpen: preview.isOpen,
    onTogglePreview: preview.toggle,
  };
  const changeText = (next: string) => {
    setText(next);
    rows.select(undefined);
    listRef.current?.scrollTo({ top: 0 });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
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
      <SearchField
        text={text}
        placeholder={
          account === undefined ? "Search" : `Search ${account.label || account.address}`
        }
        understood={findUnderstood(text, answer)}
        completion={findCompletion(text, answer)}
        inputRef={inputRef}
        listId={listId}
        previewHint={preview.hint}
        selectedId={toRowId(listId, rows.selected?.key)}
        onChangeText={changeText}
        onKeyDown={handleKeyDown}
      />
      <SearchStatus hasFailed={hasFailed} isEmpty={answer !== undefined && groups.length === 0} />
      <SearchResultList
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
