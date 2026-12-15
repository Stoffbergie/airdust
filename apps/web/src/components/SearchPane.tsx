import type { SearchResult } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";
import { Search } from "lucide-react";

import { useNowMillis } from "../lib/useNow.ts";

interface SearchPaneProps {
  readonly query: string;
  readonly results: ReadonlyArray<SearchResult>;
  readonly searching: boolean;
  readonly onQueryChange: (query: string) => void;
  readonly onOpenConversation: (conversationId: string) => void;
}

export function SearchPane({
  query,
  results,
  searching,
  onQueryChange,
  onOpenConversation,
}: SearchPaneProps) {
  const nowMillis = useNowMillis();

  let resultsContent: React.ReactNode;
  if (query.trim().length === 0) {
    resultsContent = (
      <p className="py-12 text-center text-[13.5px] text-[var(--muted)]">
        Type keywords to search locally via SQLite FTS5.
      </p>
    );
  } else if (searching) {
    resultsContent = (
      <p className="py-12 text-center text-[13.5px] text-[var(--muted)]">Searching...</p>
    );
  } else if (results.length === 0) {
    resultsContent = (
      <p className="py-12 text-center text-[13.5px] text-[var(--muted)]">
        No messages matched "{query}".
      </p>
    );
  } else {
    resultsContent = (
      <div className="space-y-2">
        <div className="pb-1 text-[12px] text-[var(--muted)]">
          {results.length} {results.length === 1 ? "result" : "results"}
        </div>
        {results.map((hit) => (
          <button
            key={`${hit.conversationId}:${hit.messageId}`}
            type="button"
            onClick={() => onOpenConversation(hit.conversationId)}
            className="flex w-full flex-col rounded-lg border border-[var(--hairline)] bg-[var(--faint)] px-4 py-3 text-left transition-colors hover:bg-[var(--soft)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[13.5px] font-semibold text-[var(--fg)]">
                {hit.conversationTitle}
              </span>
              <span className="shrink-0 text-[11.5px] text-[var(--muted)]">
                {formatCompactTimestamp(hit.createdAt, nowMillis)}
              </span>
            </div>
            <span className="mt-0.5 text-[12px] text-[var(--muted)]">{hit.fromDisplayName}</span>
            <p className="mt-1 line-clamp-2 text-[13px] text-[var(--fg-body)]">{hit.snippet}</p>
          </button>
        ))}
      </div>
    );
  }

  return (
    <section className="flex flex-1 flex-col bg-[var(--ground)]">
      <header className="border-b border-[var(--hairline)] px-6 py-4">
        <div className="mx-auto flex max-w-2xl items-center gap-2.5 rounded-lg border border-[var(--hairline-strong)] bg-[var(--faint)] px-3 py-2 focus-within:border-[var(--accent)]">
          <Search className="size-4 shrink-0 text-[var(--icon)]" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="Search every cached message across chats and channels..."
            className="w-full bg-transparent text-[14px] text-[var(--fg)] placeholder:text-[var(--muted)] outline-none"
          />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="mx-auto max-w-2xl">{resultsContent}</div>
      </div>
    </section>
  );
}
