import type { SearchResult } from "@teamdust/contracts";
import { formatCompactTimestamp } from "@teamdust/shared/timeWords";

import { formatExact } from "../lib/dayWords.ts";
import { segmentByPhrases } from "../lib/textSegments.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { PaneHeader } from "./ui/pane-header.tsx";

interface SearchPaneProps {
  readonly query: string;
  readonly results: ReadonlyArray<SearchResult>;
  readonly searching: boolean;
  readonly onOpenConversation: (
    conversationId: string,
    jumpMessageId?: string,
    threadRootId?: string | null,
  ) => void;
}

function snippetWithMatches(snippet: string, query: string): ReadonlyArray<React.ReactNode> {
  const words = query.split(/\s+/).map((word) => word.replace(/["*]/g, ""));
  return segmentByPhrases(snippet, words, { ignoreCase: true }).map((segment) =>
    segment.matched ? (
      <mark key={segment.start} className="bg-transparent font-semibold text-fg">
        {segment.text}
      </mark>
    ) : (
      segment.text
    ),
  );
}

export function SearchPane({ query, results, searching, onOpenConversation }: SearchPaneProps) {
  const nowMillis = useNowMillis();
  const trimmed = query.trim();
  const settled = !searching;

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <PaneHeader title="Messages">
        {settled && results.length > 0 ? (
          <span className="tabular shrink-0 text-label text-secondary">
            {results.length === 1 ? "1 result" : `${results.length} results`}
          </span>
        ) : null}
      </PaneHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-reader pt-3 pb-10">
        {settled && results.length === 0 ? (
          <p className="pt-2 text-ui text-secondary">
            No messages match “{trimmed}”. Try fewer or different words.
          </p>
        ) : (
          <ul className="-mx-3 flex max-w-[880px] flex-col gap-0.5">
            {results.map((hit) => (
              <li key={`${hit.conversationId}:${hit.messageId}`}>
                <button
                  type="button"
                  data-search-hit
                  onClick={() =>
                    onOpenConversation(
                      hit.conversationId,
                      hit.rootMessageId ?? hit.messageId,
                      hit.rootMessageId,
                    )
                  }
                  className="focus-inset flex w-full items-start gap-3 rounded-row px-3 py-2.5 text-left transition-colors duration-120 ease-(--ease-out-quick) hover:bg-faint"
                >
                  <SenderAvatar label={hit.fromDisplayName} size={32} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <p className="min-w-0 flex-1 truncate text-ui text-secondary">
                        <span className="font-semibold text-fg">{hit.fromDisplayName}</span> in{" "}
                        <span className="text-fg-read">{hit.conversationTitle}</span>
                      </p>
                      <time
                        dateTime={hit.createdAt}
                        title={formatExact(hit.createdAt)}
                        className="tabular shrink-0 text-meta text-muted"
                      >
                        {formatCompactTimestamp(hit.createdAt, nowMillis)}
                      </time>
                    </div>
                    <p className="line-clamp-2 max-w-[72ch] text-label text-fg-read">
                      {snippetWithMatches(hit.snippet, trimmed)}
                    </p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
