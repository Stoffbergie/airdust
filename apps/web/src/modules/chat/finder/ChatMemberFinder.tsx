import { type RefObject, useCallback, useContext, useEffect, useRef, useState } from "react";

import type { ChannelMemberView } from "@airdust/contracts";

import { useRowsInView } from "../../../ui/behaviour/useRowsInView.ts";
import { FieldInput } from "../../../ui/field-row.tsx";
import { HoverGlide } from "../../../ui/hover-glide.tsx";
import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { describeActivity } from "../../../ui/icons/presence-mark.tsx";
import { WindowedRows } from "../../../ui/windowed-rows.tsx";
import { ChatPersonContext } from "../people/chatPersonContext.ts";
import { findPeople } from "./chatSearch.ts";

const MEMBER_ROW_HEIGHT = 46;
/** How many people stand in a short list. */
export const SHORT_LIST_LENGTH = 5;

function MemberRow(props: {
  readonly person: ChannelMemberView;
  /** Whether New chat can be opened with those there is no chat with yet. */
  readonly canStartChats: boolean;
  readonly onOpenChat: (chatId: string) => void;
  readonly onLookedAt: (personId: string | undefined) => void;
  readonly onFocused: () => void;
}) {
  const { person, canStartChats, onOpenChat, onLookedAt } = props;
  const { accountId, onStartChat } = useContext(ChatPersonContext);
  const { dmId } = person;
  const canStartChat = canStartChats && accountId !== undefined && onStartChat !== undefined;
  const openChat = () => {
    if (dmId !== undefined) onOpenChat(dmId);
    else if (accountId !== undefined) onStartChat?.({ accountId, personId: person.id });
  };
  const activity = describeActivity(person);
  const row = {
    onPointerEnter: () => onLookedAt(person.id),
    onPointerLeave: () => onLookedAt(undefined),
    className:
      "group/member flex h-[46px] w-full shrink-0 items-center gap-3 rounded-[10px] px-2.5 text-left text-[14px] font-medium text-ink",
  };
  const face = (
    <>
      <AvatarBadge
        initials={person.initials}
        tint={person.tint}
        avatarUrl={person.avatarUrl}
        presence={person.presence}
        size="md"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate leading-[18px]">{person.name}</span>
        {activity !== undefined && (
          <span className="truncate text-[12.5px] leading-4 font-normal text-ink-muted">
            {activity}
          </span>
        )}
      </span>
    </>
  );
  if (person.isSelf || (dmId === undefined && !canStartChat)) {
    return (
      <div {...row}>
        {face}
        {person.isSelf && <span className="text-[13px] font-normal text-ink-muted">You</span>}
      </div>
    );
  }
  return (
    <button
      type="button"
      {...row}
      aria-label={[`Message ${person.name}`, activity].filter(Boolean).join(", ")}
      onClick={openChat}
      onFocus={props.onFocused}
      className={`${row.className} cursor-pointer`}
    >
      {face}
      <Icon
        name="chat"
        size="small"
        className="text-ink-muted opacity-0 group-hover/member:opacity-100 group-focus-visible/member:opacity-100"
      />
    </button>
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
  readonly paneRef: RefObject<HTMLElement | null>;
  readonly onOpenChat: (chatId: string) => void;
  readonly onLookedAt: (personId: string | undefined) => void;
}) {
  const { people, isEveryone, total, isShort = false, onLookedAt } = props;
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
  useEffect(() => {
    const hovered = lookedAtRef.current;
    if (hovered !== undefined && !found.some((person) => person.id === hovered)) {
      lookedAtRef.current = undefined;
      onLookedAt(undefined);
    }
  }, [found, onLookedAt]);
  return (
    <div
      className="flex min-w-0 flex-1 flex-wrap gap-2"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing || query.length === 0) return;
        event.preventDefault();
        setQuery("");
      }}
    >
      {!isShort && (
        <FieldInput
          aria-label={placeholder}
          placeholder={placeholder}
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <div ref={attachList} className="relative isolate -mx-2.5 basis-full">
        <HoverGlide rows="button" className="rounded-[10px] bg-soft" />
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
                onOpenChat={props.onOpenChat}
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
