import { type RefObject, useRef } from "react";

import { ListHeaderBar } from "../../window/ListHeaderBar.tsx";
import { ChatFinderApps } from "../chat/finder/ChatFinderApps.tsx";
import { ChatFinderBox } from "../chat/finder/ChatFinderBox.tsx";
import type { ChatFinder } from "../chat/finder/useChatFinder.ts";
import { useSearchMotion } from "./useSearchMotion.ts";

/** The title of the list, which the box to find a chat takes the place of. */
export function InboxPaneHeader(props: {
  readonly title: string;
  readonly listKey: string;
  readonly subtitle: string | null;
  readonly finder: ChatFinder;
  /** What goes down to make room for the filters of the search. */
  readonly listRef: RefObject<HTMLElement | null>;
  /** Given when the search icon opens the big search instead. */
  readonly onOpenSearch: (() => void) | undefined;
  readonly onOpenCompose: () => void;
  readonly onOpenPointed: () => void;
}) {
  const { finder, listRef } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const isBoxShown = useSearchMotion(finder.isOpen, { boxRef, listRef });
  return (
    <>
      <div className="relative shrink-0">
        <ListHeaderBar
          title={props.title}
          page={props.listKey}
          subtitle={props.subtitle}
          searchLabel={props.onOpenSearch === undefined ? "Find a chat" : undefined}
          isCovered={finder.isOpen}
          onOpenSearch={props.onOpenSearch ?? finder.open}
          onOpenCompose={props.onOpenCompose}
        />
        {isBoxShown && (
          <ChatFinderBox finder={finder} boxRef={boxRef} onOpenPointed={props.onOpenPointed} />
        )}
      </div>
      {finder.isOpen && <ChatFinderApps finder={finder} />}
    </>
  );
}
