import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { PeopleToMentionView } from "@airdust/contracts";

import {
  findPeopleToMention,
  insertAtSign,
  insertMention,
  type MentionPerson,
  type MentionSource,
  readTypedMention,
  removeAtSign,
} from "./mentions.ts";

const NOBODY: PeopleToMentionView = {
  isRead: true,
  isComplete: true,
  here: [],
  groups: [],
  everyone: [],
  others: [],
};

/**
 * Who can be named in a chat, once somebody is about to be: those in it who are known here, then
 * all of them, and everyone else in its account.
 */
function usePeopleToMention(
  source: MentionSource | undefined,
  isWanted: boolean,
): PeopleToMentionView | undefined {
  const [found, setFound] = useState<{ channelId: string; people: PeopleToMentionView }>();
  const chat = source !== undefined && "channelId" in source ? source : undefined;
  const channelId = chat?.channelId;
  const isInThread = chat?.isInThread === true;
  useEffect(() => {
    if (!isWanted || channelId === undefined) return undefined;
    let isCurrent = true;
    let known = NOBODY;
    const load = async () => {
      known = await callDaemonRpc<PeopleToMentionView>("chat.listPeopleToMention", {
        channelId,
        isInThread,
      });
      const isKnown = known.isRead || known.here.length > 0;
      if (isCurrent && isKnown) setFound({ channelId, people: known });
    };
    const loadAll = async () => {
      await load();
      await callDaemonRpc("chat.openMembers", { channelId });
      await load();
    };
    void loadAll()
      .catch(() => undefined)
      .finally(() => {
        if (isCurrent) {
          setFound((prev) => (prev?.channelId === channelId ? prev : { channelId, people: known }));
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [channelId, isInThread, isWanted]);
  if (source === undefined) return NOBODY;
  if ("people" in source) return { ...NOBODY, here: source.people };
  return found?.channelId === channelId ? found?.people : undefined;
}

/** The name being typed behind an at sign, or nothing when the cursor is elsewhere. */
function useTypedName(boxRef: RefObject<HTMLElement | null>): string | undefined {
  const [name, setName] = useState<string>();
  useEffect(() => {
    const onChange = () => setName(readTypedMention(boxRef.current)?.name);
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, [boxRef]);
  return name;
}

/** Follows the name being typed, and stays where the last one was while the list closes. */
function useTypedPlace(boxRef: RefObject<HTMLElement | null>): () => DOMRect {
  const lastRef = useRef<DOMRect>(undefined);
  return () => {
    const typed = readTypedMention(boxRef.current);
    const place = typed?.range.getBoundingClientRect() ?? lastRef.current ?? new DOMRect();
    lastRef.current = place;
    return place;
  };
}

/** The list of people that opens behind an at sign, while the keyboard stays in the text. */
export interface Mentions {
  readonly listId: string;
  readonly isOpen: boolean;
  readonly people: ReadonlyArray<MentionPerson>;
  /** How many of them, from the first, are in the chat or get the mail, when all of those are known. */
  readonly hereCount: number | undefined;
  readonly activeIndex: number;
  /** Where the list opens, so that it does not cover what is typed. */
  readonly readPlace: () => DOMRect;
  readonly onPoint: (index: number) => void;
  readonly onChoose: (person: MentionPerson) => void;
  /** Opens the list from its button, or closes it. */
  readonly onToggle: () => void;
  readonly onClose: () => void;
  /** Uses a key for the list. Tells whether it did, so that it does nothing else. */
  readonly takeKey: (event: KeyboardEvent) => boolean;
}

function toggleMentions(
  box: HTMLElement | null,
  isAsked: boolean,
  typed: string | undefined,
  clearClosed: () => void,
): void {
  if (isAsked) {
    removeAtSign(box);
    return;
  }
  clearClosed();
  if (typed === undefined) insertAtSign(box);
  else box?.focus();
}

const PENDING_KEYS = new Set(["Enter", "Escape"]);

function handlePendingKey(event: KeyboardEvent, onClose: () => void): boolean {
  if (event.key === "Tab") {
    onClose();
    return false;
  }
  if (!PENDING_KEYS.has(event.key)) return false;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Escape") onClose();
  return true;
}

function handleMentionKey(
  event: KeyboardEvent,
  options: {
    readonly isOpen: boolean;
    readonly isPending: boolean;
    readonly chosen: MentionPerson | undefined;
    readonly onClose: () => void;
    readonly onChoose: (person: MentionPerson) => void;
    readonly onStep: (by: number) => void;
  },
): boolean {
  const { isOpen, isPending, chosen, onClose, onChoose, onStep } = options;
  const hasModifier = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  if (hasModifier || event.nativeEvent.isComposing) return false;
  if (isPending) return handlePendingKey(event, onClose);
  const actions: Partial<Record<string, () => void>> = {
    Escape: onClose,
    ...(chosen !== undefined && {
      ArrowDown: () => onStep(1),
      ArrowUp: () => onStep(-1),
      Enter: () => onChoose(chosen),
      Tab: () => onChoose(chosen),
    }),
  };
  const action = isOpen ? actions[event.key] : undefined;
  if (action === undefined) return false;
  event.preventDefault();
  event.stopPropagation();
  action();
  return true;
}

function countHere({ isComplete, here }: PeopleToMentionView): number | undefined {
  return isComplete ? here.length : undefined;
}

function computeMentionState(options: {
  readonly isEnabled: boolean;
  readonly typed: string | undefined;
  readonly closedFor: string | undefined;
  readonly everyone: PeopleToMentionView | undefined;
  readonly activeId: string | undefined;
}) {
  const { isEnabled, typed, closedFor, everyone, activeId } = options;
  const isAsked = isEnabled && typed !== undefined;
  const found = isAsked ? findPeopleToMention(everyone ?? NOBODY, typed) : NOBODY;
  const people = [...found.here, ...found.others];
  const isActive = isAsked && closedFor === undefined;
  const isPending = isActive && everyone === undefined;
  const isOpen = isActive && (people.length > 0 || (typed === "" && everyone !== undefined));
  const foundIndex = activeId === undefined ? -1 : people.findIndex(({ id }) => id === activeId);
  const activeIndex = foundIndex === -1 ? 0 : foundIndex;
  return {
    people,
    hereCount: countHere(found),
    isPending,
    isOpen,
    activeIndex,
  };
}

/** Lets a text box name people, with a list that opens behind an at sign or from a button. */
export function useMentions(
  boxRef: RefObject<HTMLElement | null>,
  source: MentionSource | undefined,
): Mentions {
  const listId = useId();
  const readPlace = useTypedPlace(boxRef);
  const typed = useTypedName(boxRef);
  const [closedFor, setClosedFor] = useState<string>();
  const [active, setActive] = useState<{
    readonly name: string | undefined;
    readonly id: string | undefined;
  }>({ name: undefined, id: undefined });
  const isEnabled = source !== undefined;
  const everyone = usePeopleToMention(source, isEnabled && typed !== undefined);
  if (closedFor !== undefined && typed !== closedFor) setClosedFor(undefined);
  if (active.name !== typed) setActive({ name: typed, id: undefined });

  const { people, hereCount, isPending, isOpen, activeIndex } = computeMentionState({
    isEnabled,
    typed,
    closedFor,
    everyone,
    activeId: active.id,
  });
  const onPoint = (index: number) => setActive({ name: typed, id: people[index]?.id });
  const onClose = () => {
    setClosedFor(typed);
    setActive({ name: undefined, id: undefined });
  };
  const onChoose = (person: MentionPerson) => {
    setActive({ name: undefined, id: undefined });
    insertMention(boxRef.current, person);
  };
  const onToggle = () =>
    toggleMentions(boxRef.current, isOpen || isPending, typed, () => setClosedFor(undefined));
  const onStep = (by: number) => onPoint((activeIndex + by + people.length) % people.length);
  const takeKey = (event: KeyboardEvent) =>
    handleMentionKey(event, {
      isOpen,
      isPending,
      chosen: people[activeIndex],
      onClose,
      onChoose,
      onStep,
    });
  return {
    listId,
    isOpen,
    people,
    hereCount,
    activeIndex,
    readPlace,
    onPoint,
    onChoose,
    onToggle,
    onClose,
    takeKey,
  };
}
