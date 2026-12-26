import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatMembersView } from "@airdust/contracts";

import {
  findMentions,
  insertAtSign,
  insertMention,
  type MentionPerson,
  type MentionSource,
  readTypedMention,
  removeAtSign,
} from "./mentions.ts";

/** Who is in a chat, once somebody is about to be named: those known here, then all of them. */
function useMentionPeople(
  source: MentionSource,
  isWanted: boolean,
): ReadonlyArray<MentionPerson> | undefined {
  const [found, setFound] = useState<{ channelId: string; people: ReadonlyArray<MentionPerson> }>();
  const channelId = "channelId" in source ? source.channelId : undefined;
  useEffect(() => {
    if (!isWanted || channelId === undefined) return undefined;
    let isCurrent = true;
    const load = async () => {
      const members = await callDaemonRpc<ChatMembersView | null>("chat.getMembers", { channelId });
      const people = members?.members.filter(({ isSelf }) => !isSelf) ?? [];
      const isEveryoneNamed = members?.isRead === true && members.total === members.members.length;
      const isKnown = people.length > 0 || isEveryoneNamed;
      if (isCurrent && isKnown) setFound({ channelId, people });
    };
    const loadAll = async () => {
      await load();
      await callDaemonRpc("chat.openMembers", { channelId });
      await load();
    };
    void loadAll().catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [channelId, isWanted]);
  if ("people" in source) return source.people;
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
  isOpen: boolean,
  typed: string | undefined,
  clearClosed: () => void,
): void {
  if (isOpen) {
    removeAtSign(box);
    return;
  }
  clearClosed();
  if (typed === undefined) insertAtSign(box);
  else box?.focus();
}

/** Lets a text box name people, with a list that opens behind an at sign or from a button. */
export function useMentions(
  boxRef: RefObject<HTMLElement | null>,
  source: MentionSource,
): Mentions {
  const listId = useId();
  const readPlace = useTypedPlace(boxRef);
  const typed = useTypedName(boxRef);
  const [closedFor, setClosedFor] = useState<string>();
  const [active, setActive] = useState({ name: "", index: 0 });
  const everyone = useMentionPeople(source, typed !== undefined);
  if (closedFor !== undefined && typed !== closedFor) setClosedFor(undefined);

  const people = typed === undefined ? [] : findMentions(everyone ?? [], typed);
  const hasAnswer = people.length > 0 || (typed === "" && everyone !== undefined);
  const isOpen = typed !== undefined && closedFor === undefined && hasAnswer;
  const activeIndex =
    people.length > 0 && active.name === typed ? Math.min(active.index, people.length - 1) : 0;
  const onPoint = (index: number) => setActive({ name: typed ?? "", index });
  const onClose = () => setClosedFor(typed);
  const onChoose = (person: MentionPerson) => insertMention(boxRef.current, person);
  const onToggle = () =>
    toggleMentions(boxRef.current, isOpen, typed, () => setClosedFor(undefined));
  const step = (by: number) => onPoint((activeIndex + by + people.length) % people.length);
  const chosen = people[activeIndex];
  const actions: Partial<Record<string, () => void>> = {
    Escape: onClose,
    ...(chosen !== undefined && {
      ArrowDown: () => step(1),
      ArrowUp: () => step(-1),
      Enter: () => onChoose(chosen),
      Tab: () => onChoose(chosen),
    }),
  };
  const takeKey = (event: KeyboardEvent): boolean => {
    const hasModifier = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    const action = actions[event.key];
    if (!isOpen || hasModifier || event.nativeEvent.isComposing || action === undefined) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    action();
    return true;
  };
  return {
    listId,
    isOpen,
    people,
    activeIndex,
    readPlace,
    onPoint,
    onChoose,
    onToggle,
    onClose,
    takeKey,
  };
}
