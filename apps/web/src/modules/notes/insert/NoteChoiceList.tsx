import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { PickRow } from "../../../ui/controls/pick-row.tsx";
import { HoverGlide } from "../../../ui/hover-glide.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import type { NoteChoice } from "./noteKindChoices.ts";
import { watchNearText } from "./placeNearText.ts";

interface NoteChoiceListProps<Id extends string> {
  readonly label: string;
  readonly choices: ReadonlyArray<NoteChoice<Id>>;
  /** The words that the list belongs to. */
  readonly near: Range;
  /** What to say when there is nothing to pick. */
  readonly emptyText?: string;
  /** Leaves room for long names. */
  readonly isWide?: boolean;
  /** While loading updated choices, keep Enter from splitting the note or picking stale items. */
  readonly isBusy?: boolean;
  readonly onPick: (id: Id) => void;
  readonly onClose: () => void;
}

const STEPS: Readonly<Record<string, number | undefined>> = { ArrowDown: 1, ArrowUp: -1 };

function hasModifier(event: KeyboardEvent): boolean {
  return event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
}

function stopEvent(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function readChoiceAction(
  event: KeyboardEvent,
  isBusy: boolean,
  count: number,
): "close" | "busy" | "pick" | number | undefined {
  if (event.isComposing) return undefined;
  if (event.key === "Escape") return "close";
  if (hasModifier(event)) return undefined;
  if (isBusy && event.key === "Enter") return "busy";
  if (count === 0) return undefined;
  const step = STEPS[event.key];
  if (step !== undefined) return step;
  return !isBusy && (event.key === "Enter" || event.key === "Tab") ? "pick" : undefined;
}

function useChoiceKeys<Id extends string>(options: {
  readonly choices: ReadonlyArray<NoteChoice<Id>>;
  readonly markedChoice: NoteChoice<Id> | undefined;
  readonly markedIndex: number;
  readonly isBusy: boolean;
  readonly onMark: (id: Id | undefined) => void;
  readonly onPick: (id: Id) => void;
  readonly onClose: () => void;
}): void {
  const { choices, markedChoice, markedIndex, isBusy, onMark, onPick, onClose } = options;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const action = readChoiceAction(event, isBusy, choices.length);
      if (action === undefined) return;
      stopEvent(event);
      if (action === "close") onClose();
      else if (action === "pick" && markedChoice !== undefined) onPick(markedChoice.id);
      else if (typeof action === "number") {
        onMark(choices.at((markedIndex + action) % choices.length)?.id);
      }
    };
    document.addEventListener("keydown", press, { capture: true });
    return () => document.removeEventListener("keydown", press, { capture: true });
  }, [choices, isBusy, markedChoice, markedIndex, onClose, onMark, onPick]);
}

/**
 * A list next to the text. The caret stays in the text, so typing goes on, and the arrow keys,
 * Enter and Escape work the list.
 */
export function NoteChoiceList<Id extends string>({
  label,
  choices,
  near,
  emptyText,
  isWide = false,
  isBusy = false,
  onPick,
  onClose,
}: NoteChoiceListProps<Id>) {
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [marked, setMarked] = useState<Id>();
  const markedIndex = Math.max(
    0,
    choices.findIndex(({ id }) => id === marked),
  );
  const markedChoice = choices[markedIndex];
  useLayoutEffect(
    () =>
      listRef.current === null
        ? undefined
        : watchNearText(listRef.current, { near, side: "below" }),
    [near],
  );
  useLayoutEffect(() => {
    const text = document.activeElement;
    text?.setAttribute("aria-controls", listId);
    if (markedChoice === undefined) text?.removeAttribute("aria-activedescendant");
    else {
      const optionId = `${listId}-${markedChoice.id}`;
      text?.setAttribute("aria-activedescendant", optionId);
      document.getElementById(optionId)?.scrollIntoView({ block: "nearest" });
    }
    return () => {
      text?.removeAttribute("aria-controls");
      text?.removeAttribute("aria-activedescendant");
    };
  }, [listId, markedChoice]);
  useChoiceKeys({
    choices,
    markedChoice,
    markedIndex,
    isBusy,
    onMark: setMarked,
    onPick,
    onClose,
  });
  return (
    <div
      ref={listRef}
      id={listId}
      role="listbox"
      aria-label={label}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      className={`airdust-pop airdust-popover-enter absolute z-20 overflow-y-auto p-1.5 ${
        isWide ? "w-[360px]" : "w-[264px]"
      }`}
    >
      <HoverGlide follows="active" className="rounded-[9px] bg-soft" />
      {choices.length === 0 && <p className="px-2.5 py-1.5 text-ink-muted">{emptyText}</p>}
      {choices.map(({ id, label: name, icon, hint, startsGroup }) => (
        <div key={id}>
          {startsGroup === true && choices[0]?.id !== id && (
            <hr className="mx-2.5 my-[5px] border-0 border-t border-hairline" />
          )}
          <div
            id={`${listId}-${id}`}
            role="option"
            aria-selected={id === markedChoice?.id}
            tabIndex={-1}
            onMouseMove={() => setMarked(id)}
          >
            <PickRow
              label={name}
              note={hint}
              picture={
                typeof icon === "string" ? (
                  <Icon name={icon} />
                ) : (
                  <SourceBrandIcon kind={icon.app} size={16} />
                )
              }
              isActive={id === markedChoice?.id}
              onPick={() => onPick(id)}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
