import type { SearchResult } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";

import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";

interface SearchPaneProps {
  readonly query: string;
  readonly results: ReadonlyArray<SearchResult>;
  readonly searching: boolean;
  readonly onOpenConversation: (conversationId: string) => void;
}

export function SearchPane({ query, results, searching, onOpenConversation }: SearchPaneProps) {
  const nowMillis = useNowMillis();

  let body: React.ReactNode;
  if (query.trim().length === 0) {
    body = (
      <p className="text-body text-secondary">
        Type in the search field to query every cached message instantly.
      </p>
    );
  } else if (results.length === 0 && !searching) {
    body = (
      <p className="text-body text-secondary">Nothing matches “{query.trim()}”. Try fewer words.</p>
    );
  } else {
    body = (
      <div className="space-y-0.5">
        {results.map((hit) => (
          <button
            key={`${hit.conversationId}:${hit.messageId}`}
            type="button"
            onClick={() => onOpenConversation(hit.conversationId)}
            className="-mx-3 flex w-[calc(100%+1.5rem)] items-start gap-3 rounded-row px-3 py-3 text-left transition-colors duration-120 ease-(--ease-out-quick) hover:bg-faint"
          >
            <SenderAvatar label={hit.fromDisplayName} size={28} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-row font-medium text-fg">
                  {hit.fromDisplayName}{" "}
                  <span className="font-normal text-secondary">in {hit.conversationTitle}</span>
                </span>
                <span className="tabular shrink-0 text-row-meta text-secondary">
                  {formatCompactTimestamp(hit.createdAt, nowMillis)}
                </span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-label text-fg-body">{hit.snippet}</p>
            </div>
          </button>
        ))}
      </div>
    );
  }

  return (
    <main className="reader-ground relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="h-topline shrink-0" />
      <div className="flex-1 overflow-y-auto px-reader pt-2 pb-10">
        <div className="max-w-2xl">
          <header className="pb-6">
            <h1 className="text-subject text-fg">
              {query.trim().length > 0 ? `Results for “${query.trim()}”` : "Search"}
            </h1>
            <p className="mt-0.5 tabular text-meta text-secondary">
              {searching
                ? "Searching local SQLite FTS5 index..."
                : `${results.length} ${results.length === 1 ? "result" : "results"}`}
            </p>
          </header>

          {body}
        </div>
      </div>
    </main>
  );
}
