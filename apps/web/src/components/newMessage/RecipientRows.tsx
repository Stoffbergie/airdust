import { useMemo } from "react";

import { describeRecipient } from "../../lib/newMessage/findRecipients.ts";
import { lastWayOf, type Recipient } from "../../lib/newMessage/recipients.ts";
import { nameRecentDay, type SearchClock } from "../../lib/search/resultTime.ts";
import { HoverGlide } from "../ui/hover-glide.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { RecipientFace } from "./RecipientFace.tsx";

function scrollActiveIntoView(element: HTMLElement | null): void {
  element?.scrollIntoView({ block: "nearest" });
}

/** When they were last written with, and the app that was in. */
function LastTime(props: { readonly recipient: Recipient; readonly clock: SearchClock }) {
  const way = lastWayOf(props.recipient.ways);
  if (way === undefined) return null;
  return (
    <span className="flex shrink-0 items-center gap-2 text-[13px] text-ink-muted">
      {way.lastAtMs > 0 && nameRecentDay(way.lastAtMs, props.clock)}
      <SourceBrandIcon kind={way.kind === "mail" ? "mail" : way.source} size={17} />
    </span>
  );
}

function findSharedNames(recipients: ReadonlyArray<Recipient>): ReadonlySet<string> {
  const byName = Map.groupBy(recipients, ({ name }) => name.toLowerCase());
  return new Set([...byName].flatMap(([name, { length }]) => (length > 1 ? [name] : [])));
}

/** The people, group chats and channels to choose from. The active one is what Enter takes. */
export function RecipientRows(props: {
  readonly listId: string;
  readonly recipients: ReadonlyArray<Recipient>;
  /** Also those who are not listed, to know which names are shared. */
  readonly everyone: ReadonlyArray<Recipient>;
  readonly activeIndex: number;
  readonly clock: SearchClock;
  readonly onHover: (index: number) => void;
  readonly onPick: (recipient: Recipient) => void;
}) {
  const { listId, recipients, everyone, activeIndex } = props;
  const sharedNames = useMemo(() => findSharedNames(everyone), [everyone]);
  if (recipients.length === 0) return null;
  return (
    <div
      id={listId}
      role="listbox"
      aria-label="People and chats"
      className="relative isolate min-h-0 flex-1 overflow-y-auto px-2.5 pb-2.5"
    >
      <HoverGlide follows="active" className="rounded-[10px] bg-soft" />
      {recipients.map((recipient, index) => {
        const isActive = index === activeIndex;
        const detail = describeRecipient(recipient, sharedNames.has(recipient.name.toLowerCase()));
        return (
          <button
            key={recipient.key}
            id={`${listId}-${String(index)}`}
            ref={isActive ? scrollActiveIntoView : undefined}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={isActive}
            onMouseMove={() => {
              if (!isActive) props.onHover(index);
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => props.onPick(recipient)}
            className="flex h-11 w-full cursor-pointer items-center gap-3 rounded-[10px] px-3 text-left text-[14px] font-medium text-ink"
          >
            <RecipientFace recipient={recipient} />
            <span className="min-w-0 truncate">{recipient.name}</span>
            <span className="min-w-0 flex-1 truncate font-normal text-ink-muted">{detail}</span>
            <LastTime recipient={recipient} clock={props.clock} />
          </button>
        );
      })}
    </div>
  );
}
