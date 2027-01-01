import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import type { ChannelMemberView } from "@airdust/contracts";

import { useRowsInView } from "../../../ui/behaviour/useRowsInView.ts";
import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { HoverGlide } from "../../../ui/hover-glide.tsx";
import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { describeActivity } from "../../../ui/icons/presence-mark.tsx";
import { SearchField } from "../../../ui/search-field.tsx";
import { WindowedRows } from "../../../ui/windowed-rows.tsx";
import { ChatPersonContext, type PickedPerson } from "../people/chatPersonContext.ts";
import { findWayToChat } from "../people/findWayToChat.ts";
import { findPeople } from "./chatSearch.ts";

const MEMBER_ROW_HEIGHT = 46;
/** How many people stand in a short list. */
export const SHORT_LIST_LENGTH = 5;

function MemberRow(props: {
  readonly person: ChannelMemberView;
  /** Whether New chat can be opened with those there is no chat with yet. */
  readonly canStartChats: boolean;
  readonly onOpenPerson: (picked: PickedPerson) => void;
  readonly onLookedAt: (personId: string | undefined) => void;
  readonly onFocused: () => void;
}) {
  const { person, canStartChats, onOpenPerson, onLookedAt } = props;
  const context = useContext(ChatPersonContext);
  const activity = describeActivity(person);
  const openChat = findWayToChat({ ...person, canStartChat: canStartChats }, context);
  const { id, name, initials, tint, avatarUrl, isSelf } = person;
  const fallback = { name, initials, tint, avatarUrl, isSelf };
  return (
    <div
      data-member
      onPointerEnter={() => onLookedAt(id)}
      onPointerLeave={() => onLookedAt(undefined)}
      onFocus={props.onFocused}
      className="group/member flex h-[46px] w-full shrink-0 items-center rounded-[10px] pr-2"
    >
      <button
        type="button"
        aria-label={[`About ${name}`, activity].filter(Boolean).join(", ")}
        onClick={() => onOpenPerson({ personId: id, fallback })}
        className="flex h-full min-w-0 flex-1 cursor-pointer scroll-mt-[66px] items-center gap-3 rounded-[10px] px-2.5 text-left text-[14px] font-medium text-ink"
      >
        <AvatarBadge
          initials={initials}
          tint={tint}
          avatarUrl={avatarUrl}
          presence={person.presence}
          size="md"
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate leading-[18px]">{name}</span>
          {activity !== undefined && (
            <span className="truncate text-[12.5px] leading-4 font-normal text-ink-muted">
              {activity}
            </span>
          )}
        </span>
        {isSelf && <span className="text-[13px] font-normal text-ink-muted">You</span>}
      </button>
      {openChat !== undefined && (
        <span className="inline-flex opacity-0 group-focus-within/member:opacity-100 group-hover/member:opacity-100">
          <IconButton label={`Message ${name}`} onClick={openChat}>
            <Icon name="chat" size="small" />
          </IconButton>
        </span>
      )}
    </div>
  );
}

/** Follows where a list starts in the pane that scrolls it, as what stands above it grows. */
function useListTop() {
  const [top, setTop] = useState(0);
  const attachList = useCallback((list: HTMLElement | null) => {
    if (list === null) return undefined;
    const content = list.closest("[data-pane-content]");
    const resizes = new ResizeObserver(() => setTop(list.offsetTop));
    if (content !== null) resizes.observe(content);
    return () => resizes.disconnect();
  }, []);
  return { top, attachList };
}

function describePlaceholder(isEveryone: boolean, total: number): string {
  if (isEveryone) return total === 1 ? "1 member" : `Find one of ${String(total)} members`;
  if (total > 0) return `Find recent writers (${String(total)} members)`;
  return "Find someone who wrote here";
}

/** The people in a conversation, found by name. */
export function ChatMemberFinder(props: {
  readonly people: ReadonlyArray<ChannelMemberView>;
  /** False when Teams or Slack did not say who is in it, and only those who wrote are known. */
  readonly isEveryone: boolean;
  /** Can be more than the people listed. */
  readonly total: number;
  /** Shows the first few, without a field to find the others with. */
  readonly isShort?: boolean;
  /** Escape takes the typed name away first, where it would close the pane. */
  readonly clearsOnEscape?: boolean;
  readonly paneRef: RefObject<HTMLElement | null>;
  readonly onOpenPerson: (picked: PickedPerson) => void;
  readonly onLookedAt: (personId: string | undefined) => void;
}) {
  const { people, isEveryone, total, isShort = false, clearsOnEscape = false, onLookedAt } = props;
  const [query, setQuery] = useState("");
  const [focusedId, setFocusedId] = useState("");
  const lookedAtRef = useRef<string | undefined>(undefined);
  const inView = useRowsInView(props.paneRef);
  const { top, attachList } = useListTop();
  const placeholder = describePlaceholder(isEveryone, total);
  const found = isShort ? people.slice(0, SHORT_LIST_LENGTH) : findPeople(people, query);
  const isSomeoneUnnamed = isEveryone && total > people.length;
  const saysUnnamed = isSomeoneUnnamed && (found.length === 0 || found.length === people.length);
  const handleLookedAt = (personId: string | undefined) => {
    lookedAtRef.current = personId;
    onLookedAt(personId);
  };
  const clearOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || query === "") return;
    event.preventDefault();
    setQuery("");
  };
  useEffect(() => {
    const hovered = lookedAtRef.current;
    if (hovered !== undefined && !found.some((person) => person.id === hovered)) {
      lookedAtRef.current = undefined;
      onLookedAt(undefined);
    }
  }, [found, onLookedAt]);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {!isShort && (
        <div className="sticky top-0 z-[1] bg-[var(--sheet-canvas)] pt-[18px] pb-2.5">
          <SearchField
            label={placeholder}
            value={query}
            onSearch={setQuery}
            onKeyDown={clearsOnEscape ? clearOnEscape : undefined}
          />
        </div>
      )}
      <div ref={attachList} className="relative isolate -mx-2.5">
        <HoverGlide rows="[data-member]" className="rounded-[10px] bg-soft" />
        <WindowedRows
          count={found.length}
          rowHeight={MEMBER_ROW_HEIGHT}
          top={top}
          inView={inView}
          kept={[found.findIndex((person) => person.id === focusedId)]}
        >
          {(index) => {
            const person = found[index]!;
            return (
              <MemberRow
                key={person.id}
                person={person}
                canStartChats={isEveryone}
                onOpenPerson={props.onOpenPerson}
                onLookedAt={handleLookedAt}
                onFocused={() => setFocusedId(person.id)}
              />
            );
          }}
        </WindowedRows>
        {(found.length === 0 || saysUnnamed) && (
          <p className="p-2.5 text-[14px] text-ink-muted">
            {saysUnnamed ? "Not every name is known yet." : "Nobody by that name"}
          </p>
        )}
      </div>
    </div>
  );
}
