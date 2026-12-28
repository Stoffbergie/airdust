import { Search } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { openExternalLink } from "../lib/desktopHost.ts";
import {
  type EmojiChoice,
  type EmojiGroup,
  searchEmoji,
  toOwnGroup,
  toRecentGroup,
  useStandardEmoji,
} from "../lib/emojiChoices.ts";
import { moveInEmojiGrid } from "../lib/emojiGrid.ts";
import { useOwnEmoji } from "../lib/ownEmoji.ts";
import { useReactionChoices } from "../lib/reactionChoices.ts";
import { listRecentEmoji } from "../lib/recentEmoji.ts";
import { useUsedEmoji } from "../lib/usedEmoji.ts";
import { EmojiGrid } from "./EmojiGrid.tsx";
import { EmojiPicture } from "./EmojiPicture.tsx";

/** All emoji for one account, with recent ones in front. */
function useEmojiGroups(accountId: string | undefined, question: string, isForReaction: boolean) {
  const standard = useStandardEmoji();
  const isOffered = useReactionChoices(isForReaction ? accountId : undefined);
  const own = useOwnEmoji(accountId);
  const used = useUsedEmoji(accountId);
  const isKnown = isOffered !== undefined && used !== undefined;
  const all = useMemo(() => {
    const ownGroup = own && toOwnGroup(accountId, own);
    const everything = ownGroup === undefined ? standard : [ownGroup, ...standard];
    const groups = everything.map((group) => ({
      ...group,
      choices: isKnown ? group.choices.filter(isOffered) : [],
    }));
    const recent = listRecentEmoji(
      groups.flatMap(({ choices }) => choices),
      used ?? [],
    );
    return { groups, recent: toRecentGroup(recent) };
  }, [accountId, own, standard, isOffered, used, isKnown]);
  const shown = useMemo(() => {
    const found = searchEmoji(all.groups, question);
    const groups = question.trim() === "" ? [all.recent, ...found] : found;
    return groups.filter(({ choices }) => choices.length > 0);
  }, [all, question]);
  return { shown, isLoaded: standard.length > 0 && isKnown, addUrl: own?.addUrl };
}

/** A group and the place of its first emoji among all that are shown. */
interface PlacedGroup {
  readonly group: EmojiGroup;
  readonly start: number;
}

function placeGroups(groups: ReadonlyArray<EmojiGroup>): ReadonlyArray<PlacedGroup> {
  return groups.map((group, index) => ({
    group,
    start: groups.slice(0, index).reduce((sum, { choices }) => sum + choices.length, 0),
  }));
}

function EmojiTabs(props: {
  readonly groups: ReadonlyArray<EmojiGroup>;
  readonly activeName: string | undefined;
  readonly onOpen: (name: string) => void;
}) {
  return (
    <div className="flex shrink-0 justify-between border-b border-hairline px-2.5 pb-2">
      {props.groups.map(({ name, icon }) => {
        const isActive = name === props.activeName;
        return (
          <button
            key={name}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={isActive}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => props.onOpen(name)}
            className={`flex size-[30px] cursor-pointer items-center justify-center rounded-[8px] hover:bg-ink/9 hover:opacity-100 hover:grayscale-0 ${
              isActive ? "bg-ink/9" : "opacity-70 grayscale"
            }`}
          >
            <EmojiPicture choice={icon} size={19} />
          </button>
        );
      })}
    </div>
  );
}

function EmojiFooter(props: {
  readonly choice: EmojiChoice | undefined;
  readonly addUrl: string | undefined;
}) {
  const { choice, addUrl } = props;
  return (
    <div className="flex h-14 shrink-0 items-center gap-[11px] border-t border-hairline px-3.5">
      {choice !== undefined && <EmojiPicture choice={choice} size={32} />}
      <span className="min-w-0 flex-1">
        <b className="block truncate text-[13.5px] leading-[18px] font-semibold">
          {choice?.ownerId === undefined ? choice?.name : choice.text}
        </b>
        <small className="block truncate text-[12px] leading-4 text-ink-muted">
          {choice?.groupName}
        </small>
      </span>
      {addUrl !== undefined && (
        <button
          type="button"
          onClick={() => openExternalLink(addUrl)}
          className="airdust-press h-8 shrink-0 cursor-pointer rounded-full bg-ink/7 px-3.5 text-[13px] font-semibold hover:bg-ink/10"
        >
          Add your own
        </button>
      )}
    </div>
  );
}

function readIndex(event: SyntheticEvent): number | undefined {
  const button = event.target instanceof Element && event.target.closest("[data-index]");
  return button instanceof HTMLElement ? Number(button.dataset["index"]) : undefined;
}

function findSections(list: HTMLElement | null): ReadonlyArray<HTMLElement> {
  return [...(list?.querySelectorAll<HTMLElement>("[data-group]") ?? [])];
}

function EmojiList(props: {
  readonly listId: string;
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly groups: ReadonlyArray<PlacedGroup>;
  readonly activeIndex: number;
  readonly idPrefix: string;
  readonly onReach: (groupName: string | undefined) => void;
  readonly onPoint: (index: number) => void;
  readonly onPick: (choice: EmojiChoice) => void;
}) {
  const { listRef, activeIndex } = props;
  const handleScroll = (top: number) => {
    const passed = findSections(listRef.current).filter(({ offsetTop }) => offsetTop <= top + 8);
    props.onReach(passed.at(-1)?.dataset["group"]);
  };
  return (
    <div
      id={props.listId}
      ref={listRef}
      role="listbox"
      aria-label="Emoji"
      onScroll={(event) => handleScroll(event.currentTarget.scrollTop)}
      onPointerMove={(event) => props.onPoint(readIndex(event) ?? activeIndex)}
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-2.5"
    >
      {props.groups.map(({ group, start }) => {
        const offset = activeIndex - start;
        return (
          <EmojiGrid
            key={group.name}
            group={group}
            start={start}
            activeOffset={offset >= 0 && offset < group.choices.length ? offset : -1}
            idPrefix={props.idPrefix}
            onPick={props.onPick}
          />
        );
      })}
    </div>
  );
}

function EmojiSearch(props: {
  readonly question: string;
  readonly listId: string;
  readonly hasChoices: boolean;
  readonly activeId: string | undefined;
  readonly onSearch: (question: string) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}) {
  return (
    <label className="mx-3 mt-3 mb-2 flex h-9 shrink-0 items-center gap-2 rounded-[10px] bg-ink/6 px-[11px] text-ink-muted">
      <Search size={15} strokeWidth={2.2} aria-hidden="true" />
      <input
        type="text"
        role="combobox"
        aria-expanded={props.hasChoices}
        aria-controls={props.hasChoices ? props.listId : undefined}
        value={props.question}
        placeholder="Search all emoji"
        aria-label="Search all emoji"
        aria-activedescendant={props.activeId}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => props.onSearch(event.target.value)}
        onKeyDown={props.onKeyDown}
        className="min-w-0 flex-1 border-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
      />
    </label>
  );
}

function choiceKey(sectionName: string, choice: EmojiChoice): string {
  return `${sectionName}\0${choice.ownerId ?? ""}\0${choice.text}`;
}

/** Every emoji with a search field, which keeps the keyboard while the arrows move below it. */
export function EmojiPanel(props: {
  readonly accountId: string | undefined;
  readonly isForReaction: boolean;
  readonly onPick: (choice: EmojiChoice) => void;
}) {
  const [question, setQuestion] = useState("");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [reachedGroup, setReachedGroup] = useState<string>();
  const listRef = useRef<HTMLDivElement>(null);
  const idPrefix = useId();
  const listId = `${idPrefix}-list`;
  const { shown, isLoaded, addUrl } = useEmojiGroups(
    props.accountId,
    question,
    props.isForReaction,
  );
  const placed = placeGroups(shown);
  const choices = shown.flatMap((group) =>
    group.choices.map((choice) => ({ choice, key: choiceKey(group.name, choice) })),
  );
  const matchedIndex =
    activeKey === null ? -1 : choices.findIndex((entry) => entry.key === activeKey);
  const activeIndex = matchedIndex >= 0 ? matchedIndex : 0;
  const active = choices[activeIndex]?.choice;
  const selectIndex = (index: number) => setActiveKey(choices[index]?.key ?? null);
  const previousRef = useRef<{ readonly key: string | null; readonly index: number }>({
    key: null,
    index: 0,
  });
  useEffect(() => {
    const prev = previousRef.current;
    previousRef.current = { key: activeKey, index: activeIndex };
    if (activeKey !== null && prev.key === activeKey && prev.index !== activeIndex) {
      document
        .getElementById(`${idPrefix}-${String(activeIndex)}`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [activeKey, activeIndex, idPrefix]);

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (active !== undefined) props.onPick(active);
      return;
    }
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const sizes = shown.map((group) => group.choices.length);
    const next = moveInEmojiGrid(sizes, activeIndex, event.key);
    if (next === undefined || choices.length === 0) return;
    event.preventDefault();
    selectIndex(next);
    document.getElementById(`${idPrefix}-${String(next)}`)?.scrollIntoView({ block: "nearest" });
  };
  const handleSearch = (next: string) => {
    setQuestion(next);
    setActiveKey(null);
    setReachedGroup(undefined);
    listRef.current?.scrollTo({ top: 0 });
  };
  const showGroup = (name: string) => {
    const section = findSections(listRef.current).find(({ dataset }) => dataset["group"] === name);
    listRef.current?.scrollTo({ top: section?.offsetTop ?? 0 });
    setReachedGroup(name);
    const target = placed.find(({ group }) => group.name === name);
    if (target !== undefined) selectIndex(target.start);
  };

  return (
    <>
      <EmojiSearch
        question={question}
        listId={listId}
        hasChoices={choices.length > 0}
        activeId={active && `${idPrefix}-${String(activeIndex)}`}
        onSearch={handleSearch}
        onKeyDown={handleKeyDown}
      />
      <EmojiTabs groups={shown} activeName={reachedGroup ?? shown[0]?.name} onOpen={showGroup} />
      {isLoaded && choices.length === 0 ? (
        <p className="flex-1 px-5 py-10 text-center text-[13.5px] text-ink-muted">
          Nothing by that name
        </p>
      ) : (
        <EmojiList
          listId={listId}
          listRef={listRef}
          groups={placed}
          activeIndex={activeIndex}
          idPrefix={idPrefix}
          onReach={setReachedGroup}
          onPoint={selectIndex}
          onPick={props.onPick}
        />
      )}
      <EmojiFooter choice={active} addUrl={addUrl} />
    </>
  );
}
