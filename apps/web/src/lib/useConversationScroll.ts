import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";

const TOP_SPACE = 24;
const CLOSE_TO_END = 4;

/** Marks an entry of a conversation, so that it can be brought into view by its id. */
export const CONVERSATION_ENTRY = "data-conversation-entry";

const READER_ACTED = "airdust:reader-acted";

/** Tells the conversation that the reader opened or closed something in it, so it stays there. */
export function stayInPlace(element: Element): void {
  element.dispatchEvent(new Event(READER_ACTED, { bubbles: true }));
}

/** Something the reader wrote, which can be taken back while it is leaving. */
interface OwnEntry {
  readonly id: string;
  readonly isLeaving: boolean;
  readonly isCountingDown: boolean;
}

/**
 * Where to scroll for an entry: to its start, which for the first is that of the conversation, or
 * to its end when `isEndShown` and it is taller.
 */
function measureTop(viewport: HTMLElement, id: string, isEndShown: boolean): number | undefined {
  const entry = viewport.querySelector(`[${CONVERSATION_ENTRY}="${CSS.escape(id)}"]`);
  if (entry === null) return undefined;
  if (!isEndShown && entry === viewport.querySelector(`[${CONVERSATION_ENTRY}]`)) return 0;
  const { top, height } = entry.getBoundingClientRect();
  const start = viewport.scrollTop + top - viewport.getBoundingClientRect().top - TOP_SPACE;
  const end = start + height + 2 * TOP_SPACE - viewport.clientHeight;
  return isEndShown ? Math.max(start, end) : start;
}

function isScrolledToEnd({ scrollHeight, scrollTop, clientHeight }: HTMLElement): boolean {
  return scrollHeight - scrollTop - clientHeight < CLOSE_TO_END;
}

interface Shown {
  readonly pick?: string;
  readonly pickedId?: string | undefined;
  readonly lastMessageId?: string | undefined;
  /** The entry that is kept in place, until the reader scrolls. */
  readonly keptId?: string | undefined;
}

function isNewlyWrittenOrSent(entry: OwnEntry, known: ReadonlyMap<string, OwnEntry>): boolean {
  const before = known.get(entry.id);
  return before === undefined || (entry.isLeaving && !before.isLeaving);
}

/** The picked entry when it only came in now, or goes by another id than it did. */
function findNewPick(before: Shown, now: Shown): string | undefined {
  if (now.pickedId === before.pickedId || before.keptId === undefined) return undefined;
  const isStillKept = before.pickedId === undefined || before.keptId === before.pickedId;
  return isStillKept ? now.pickedId : undefined;
}

/** Finds the entry to keep in place after something in the conversation changed. */
function chooseKeptEntry(options: {
  readonly before: Shown;
  readonly now: Shown;
  readonly openOwnId: string | undefined;
  readonly justSentId: string | undefined;
  readonly isAtEnd: boolean;
}): string | undefined {
  const { before, now, openOwnId, justSentId, isAtEnd } = options;
  if (before.pick !== now.pick) return now.pickedId ?? openOwnId ?? now.lastMessageId;
  const newPick = findNewPick(before, now);
  if (newPick !== undefined) return newPick;
  if (justSentId !== undefined) return justSentId;
  if (before.lastMessageId === now.lastMessageId || now.lastMessageId === undefined) {
    return before.keptId;
  }
  const isPickInPlace = before.pickedId !== undefined && before.keptId === before.pickedId;
  return isAtEnd && !isPickInPlace ? now.lastMessageId : before.keptId;
}

function findOpenOwnId(
  ownEntries: ReadonlyArray<OwnEntry>,
  lastMessageId: string | undefined,
): string | undefined {
  return (
    ownEntries.findLast((entry) => entry.isCountingDown)?.id ??
    (lastMessageId === undefined ? ownEntries.at(-1)?.id : undefined)
  );
}

/** Leaves the scrolling to the reader from now on. */
function letGo(viewport: HTMLElement, shown: RefObject<Shown>): void {
  shown.current = { ...shown.current, keptId: undefined };
  viewport.style.overflowAnchor = "";
}

function useResizePlace(
  viewportRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  place: () => void,
): void {
  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (viewport === null && content === null) return;
    const observer = new ResizeObserver(place);
    if (viewport !== null) observer.observe(viewport);
    if (content !== null) observer.observe(content);
    return () => observer.disconnect();
  }, [viewportRef, contentRef, place]);
}

interface ConversationScrollOptions {
  readonly pick: string;
  readonly pickedId: string | undefined;
  readonly lastMessageId: string | undefined;
  readonly ownEntries: ReadonlyArray<OwnEntry>;
}

interface ConversationScrollResult {
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly contentRef: RefObject<HTMLDivElement | null>;
  readonly onScroll: () => void;
}

/**
 * Opens a conversation at its newest entry, or at the one that was picked, and keeps it there while
 * mail above and below is still taking its height. The reader's own scrolling ends that, and so
 * does {@link stayInPlace}. An entry that is added later only comes into view for who was at the
 * end, or when it is one of `ownEntries` that was just written or sent. Nothing takes the place of
 * an entry that was picked.
 */
export function useConversationScroll(
  options: ConversationScrollOptions,
): ConversationScrollResult {
  const { pick, pickedId, lastMessageId, ownEntries } = options;
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const shown = useRef<Shown>({});
  const knownOwnEntries = useRef(new Map<string, OwnEntry>());
  const placedAt = useRef(0);
  const isAtEnd = useRef(true);

  const place = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport === null || viewport.clientHeight === 0) return;
    const { keptId } = shown.current;
    const top =
      keptId === undefined
        ? undefined
        : measureTop(viewport, keptId, knownOwnEntries.current.has(keptId));
    if (top !== undefined) {
      viewport.style.overflowAnchor = "none";
      viewport.scrollTop = top;
      placedAt.current = viewport.scrollTop;
    }
    isAtEnd.current = isScrolledToEnd(viewport);
  }, []);

  useLayoutEffect(() => {
    if (lastMessageId === undefined && ownEntries.length === 0) return;
    if (shown.current.pick !== pick) knownOwnEntries.current.clear();
    const justSentId = ownEntries.findLast((entry) =>
      isNewlyWrittenOrSent(entry, knownOwnEntries.current),
    )?.id;
    const now = { pick, pickedId, lastMessageId };
    const keptId = chooseKeptEntry({
      before: shown.current,
      now,
      openOwnId: findOpenOwnId(ownEntries, lastMessageId),
      justSentId,
      isAtEnd: isAtEnd.current,
    });
    shown.current = { ...now, keptId };
    knownOwnEntries.current = new Map(ownEntries.map((entry) => [entry.id, entry]));
    place();
  }, [pick, pickedId, lastMessageId, ownEntries, place]);

  useResizePlace(viewportRef, contentRef, place);

  const onScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport === null || viewport.clientHeight === 0) return;
    isAtEnd.current = isScrolledToEnd(viewport);
    if (Math.abs(viewport.scrollTop - placedAt.current) < 2) return;
    letGo(viewport, shown);
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    const onReaderActed = () => letGo(viewport, shown);
    viewport.addEventListener(READER_ACTED, onReaderActed);
    return () => viewport.removeEventListener(READER_ACTED, onReaderActed);
  }, []);

  return { viewportRef, contentRef, onScroll };
}
