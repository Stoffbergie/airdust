import { type KeyboardEvent, useId, useMemo, useRef, useState } from "react";

import { createSearchActions, openSearchResult } from "../../lib/search/openSearchResult.ts";
import { listRecentResults } from "../../lib/search/recentResults.ts";
import type { SearchRow } from "../../lib/search/searchRows.ts";
import { findCompletion, findUnderstood } from "../../lib/search/typedText.ts";
import { useSearchRows } from "../../lib/search/useSearchRows.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { findOpenAccount } from "../../lib/useEmailDraft.ts";
import { OverlayShell } from "../ui/overlay-shell.tsx";
import { SearchField } from "./SearchField.tsx";
import { SearchResultList, toRowId } from "./SearchResultList.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

function useRowContext(ws: Workspace, text: string, words: ReadonlyArray<string>) {
  const { channels, directMessages } = ws;
  const chats = useMemo(
    () => new Map([...channels, ...directMessages].map((chat) => [chat.id, chat])),
    [channels, directMessages],
  );
  const clock = { nowMs: ws.nowMs, useUtc: ws.daemonMode === "local-fixtures" };
  return { text, words, clock, chats };
}

/**
 * Finds anything in the accounts in view by who, when and kind, and starts new things. With one
 * account on screen it only looks in that one.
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
  const rowContext = useRowContext(ws, answer?.query ?? text, answer?.words ?? []);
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
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    rows.moveSelection(step);
    window.requestAnimationFrame(() => {
      const selected = listRef.current?.querySelector('[aria-selected="true"]');
      selected?.scrollIntoView({ block: "nearest" });
    });
  };

  return (
    <OverlayShell
      onClose={onClose}
      title="Search Airdust"
      align="top"
      isInstant
      widthClass="w-[640px]"
      initialFocus={() => inputRef.current}
    >
      <SearchField
        text={text}
        placeholder={
          account === undefined ? "Search" : `Search ${account.label || account.address}`
        }
        understood={findUnderstood(text, answer)}
        completion={findCompletion(text, answer)}
        inputRef={inputRef}
        listId={listId}
        selectedId={toRowId(listId, rows.selectedKey)}
        onChangeText={changeText}
        onKeyDown={handleKeyDown}
      />
      {hasFailed && (
        <p role="status" className="px-[22px] pb-4 text-[13.5px] text-ink-muted">
          Search is not available right now.
        </p>
      )}
      {!hasFailed && answer !== undefined && groups.length === 0 && (
        <p role="status" className="px-[22px] pb-4 text-[13.5px] text-ink-muted">
          No results
        </p>
      )}
      <SearchResultList
        listId={listId}
        listRef={listRef}
        groups={groups}
        context={rowContext}
        selectedKey={rows.selectedKey}
        onSelect={rows.select}
        onRun={run}
      />
    </OverlayShell>
  );
}
