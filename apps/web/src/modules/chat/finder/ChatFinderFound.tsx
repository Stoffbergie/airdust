import { type RefObject, useDeferredValue, useLayoutEffect, useRef } from "react";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { RowNotice } from "../../../window/rowNotices.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { InboxFeedList, type InboxRowListProps } from "../../inbox/list/InboxFeedList.tsx";
import { FoundWordsContext } from "../../search/foundWords.ts";
import type { InboxLines } from "../../settings/look.ts";
import type { ChatFinder } from "./useChatFinder.ts";

/** How many rows come with the first letter. The rest follows right after, for it to show at once. */
const FIRST_ROWS = 16;

const NO_NOTICES: ReadonlyMap<string, RowNotice> = new Map();

/** Starts the rows at the top again when something else is looked for. */
function useStartAtTop(areaRef: RefObject<HTMLElement | null>, { text, app }: ChatFinder): void {
  const lastSearch = useRef("");
  useLayoutEffect(() => {
    const search = `${app ?? ""} ${text}`;
    if (lastSearch.current === search) return;
    lastSearch.current = search;
    areaRef.current?.querySelector('[role="listbox"]')?.scrollTo({ top: 0 });
  }, [areaRef, text, app]);
}

/** What the search found, over the list, which stays below as it was. */
export function ChatFinderFound(props: {
  readonly finder: ChatFinder;
  readonly onSearchMessages: (text: string) => void;
  readonly rows: ReadonlyArray<InboxItem>;
  /** What it shares with the list below. */
  readonly rowProps: InboxRowListProps;
  readonly lines: InboxLines;
  readonly noticeById: ReadonlyMap<string, RowNotice>;
  readonly onClickSelected: (id: string) => void;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
}) {
  const { finder } = props;
  const areaRef = useRef<HTMLDivElement>(null);
  const hasAllRows = useDeferredValue(true, false);
  useStartAtTop(areaRef, finder);
  const text = finder.text.trim();
  return (
    <div ref={areaRef} className="absolute inset-0 z-[2] flex flex-col bg-[var(--sheet-list)]">
      {props.rows.length === 0 ? (
        <p role="status" className="flex-1 px-[18px] py-3 text-[12.5px] text-ink-muted">
          {finder.isTyped ? `No chat or person called “${text}”` : "No chats here"}
        </p>
      ) : (
        <FoundWordsContext value={finder.words}>
          <InboxFeedList
            {...props.rowProps}
            pointedId={finder.pointedItem?.id}
            lines={finder.isTyped ? "one" : props.lines}
            isChats={!finder.isTyped}
            items={hasAllRows ? props.rows : props.rows.slice(0, FIRST_ROWS)}
            noticeById={finder.isTyped ? NO_NOTICES : props.noticeById}
            onSelectItem={props.onSelectItem}
            onClickSelected={props.onClickSelected}
          />
        </FoundWordsContext>
      )}
      {finder.isTyped && (
        <button
          type="button"
          onClick={() => props.onSearchMessages(text)}
          className="m-2 mt-0 flex h-[42px] shrink-0 cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[13px] text-ink-secondary hover:bg-surface-hover"
        >
          <Icon name="search" className="text-ink-muted" />
          <span className="truncate">Search in messages for “{text}”</span>
        </button>
      )}
    </div>
  );
}
