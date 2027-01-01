import { type RefObject, useContext, useEffect, useId, useRef, useState } from "react";

import { findCountryFlag } from "@airdust/shared/emoji/countryFlag";

import { ChatPersonContext } from "../chat/people/chatPersonContext.ts";
import { insertWritten, selectRange } from "../writing/editor/writtenEditing.ts";
import {
  type EmojiChoice,
  type EmojiGroup,
  searchEmoji,
  toEmojiSpan,
  useStandardEmoji,
} from "./emojiChoices.ts";
import { useOwnEmojiCatalog } from "./ownEmoji.ts";
import { loadStandardNames, readTypedWord } from "./typedEmoji.ts";

const START_RE = /^:(?<start>(?!_+$)[a-z0-9_+-]{2,})$/i;
const MAX_CHOICES = 7;

function readStart(box: HTMLElement | null): string | undefined {
  return START_RE.exec(readTypedWord(box)?.word ?? "")?.groups?.["start"]?.toLowerCase();
}

/** The start of a name typed behind a colon, or nothing when the cursor is elsewhere. */
function useTypedStart(boxRef: RefObject<HTMLElement | null>): string | undefined {
  const [start, setStart] = useState<string>();
  useEffect(() => {
    const onChange = () => setStart(readStart(boxRef.current));
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, [boxRef]);
  return start;
}

function useStandardNames(isWanted: boolean): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (isWanted) void loadStandardNames().then(setNames);
  }, [isWanted]);
  return names;
}

/** Finds emoji by name, then by its start, those of the workspace first, and then by other words. */
function findChoices(
  start: string,
  known: {
    readonly accountId: string | undefined;
    readonly ownNames: ReadonlySet<string>;
    readonly names: ReadonlyMap<string, string>;
    readonly groups: ReadonlyArray<EmojiGroup>;
  },
): ReadonlyArray<EmojiChoice> {
  const { accountId = "", ownNames, names, groups } = known;
  const look = { searchText: "", groupName: "" };
  const own = [...ownNames]
    .filter((name) => name.startsWith(start))
    .map((name) => ({ ...look, text: `:${name}:`, name, ownerId: accountId }));
  const named = [...names]
    .filter(([name]) => name.startsWith(start))
    .map(([name, text]) => ({ ...look, text, name }));
  const flag = findCountryFlag(start);
  const flags = groups
    .flatMap(({ choices }) => choices)
    .filter(({ text }) => text === flag)
    .map(({ text }) => ({ ...look, text, name: start }));
  const exact = [...own, ...named].filter(({ name }) => name === start);
  const others = searchEmoji(groups, start.replaceAll("_", " ")).flatMap(({ choices }) => choices);
  const byText = new Map<string, EmojiChoice>();
  for (const choice of [...exact, ...flags, ...own, ...named, ...others]) {
    if (!byText.has(choice.text)) byText.set(choice.text, choice);
  }
  return [...byText.values()].slice(0, MAX_CHOICES);
}

/** The list of emoji that opens behind a colon and two letters, while the text keeps the keyboard. */
export interface EmojiMenu {
  readonly listId: string;
  readonly isOpen: boolean;
  readonly choices: ReadonlyArray<EmojiChoice>;
  readonly activeIndex: number;
  readonly readPlace: () => DOMRect;
  readonly onPoint: (index: number) => void;
  readonly onChoose: (choice: EmojiChoice) => void;
  readonly onClose: () => void;
}

/** Uses the keys of the list before the text box and the message around it see them. */
function useMenuKeys(boxRef: RefObject<HTMLElement | null>, menu: EmojiMenu): void {
  const { isOpen, choices, activeIndex, onPoint, onChoose, onClose } = menu;
  useEffect(() => {
    const box = boxRef.current;
    const chosen = choices[activeIndex];
    if (box === null || !isOpen || chosen === undefined) return undefined;
    const step = (by: number) => onPoint((activeIndex + by + choices.length) % choices.length);
    const actions = new Map([
      ["ArrowDown", () => step(1)],
      ["ArrowUp", () => step(-1)],
      ["Enter", () => onChoose(chosen)],
      ["Tab", () => onChoose(chosen)],
      ["Escape", onClose],
    ]);
    const onKeyDown = (event: KeyboardEvent) => {
      const hasModifier = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      const action = hasModifier || event.isComposing ? undefined : actions.get(event.key);
      if (action === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    };
    box.addEventListener("keydown", onKeyDown);
    return () => box.removeEventListener("keydown", onKeyDown);
  }, [boxRef, isOpen, choices, activeIndex, onPoint, onChoose, onClose]);
}

/** What was done in the list for the name typed so far. */
interface ListState {
  readonly start: string | undefined;
  readonly activeText?: string | undefined;
  readonly isClosed?: boolean;
}

/** Lets a text box find an emoji by its name. */
export function useEmojiMenu(
  boxRef: RefObject<HTMLElement | null>,
  accountId: string | undefined,
): EmojiMenu {
  const listId = useId();
  const start = useTypedStart(boxRef);
  const [list, setList] = useState<ListState>({ start });
  const lastPlaceRef = useRef<DOMRect>(undefined);
  const isWanted = start !== undefined;
  const { revision } = useContext(ChatPersonContext);
  const { names: ownNames } = useOwnEmojiCatalog(accountId, revision);
  const names = useStandardNames(isWanted);
  const groups = useStandardEmoji(isWanted);
  if (list.start !== start) setList({ start });
  const choices = isWanted ? findChoices(start, { accountId, ownNames, names, groups }) : [];
  const activeIndex = choices.findIndex(({ text }) => text === list.activeText);
  const menu: EmojiMenu = {
    listId,
    isOpen: choices.length > 0 && list.isClosed !== true,
    choices,
    activeIndex: Math.max(activeIndex, 0),
    readPlace: () => {
      const typed = readStart(boxRef.current) && readTypedWord(boxRef.current);
      if (typed) lastPlaceRef.current = typed.range.getBoundingClientRect();
      return lastPlaceRef.current ?? new DOMRect();
    },
    onPoint: (index) => setList({ start, activeText: choices[index]?.text }),
    onChoose: (choice) => {
      const typed = readTypedWord(boxRef.current);
      if (typed === undefined) return;
      selectRange(typed.range);
      const emoji = toEmojiSpan(choice);
      const spans =
        emoji.emoji === undefined ? [{ text: `${emoji.text} ` }] : [emoji, { text: " " }];
      insertWritten(boxRef.current, [{ kind: "text", spans }]);
    },
    onClose: () => setList({ start, isClosed: true }),
  };
  useMenuKeys(boxRef, menu);
  return menu;
}
