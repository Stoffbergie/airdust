import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import type { NoteChoice } from "../lib/notes/noteKindChoices.ts";
import { watchNearText } from "../lib/notes/placeNearText.ts";
import { PickRow } from "./ui/pick-row.tsx";

interface NoteChoiceListProps<Id extends string> {
  readonly label: string;
  readonly choices: ReadonlyArray<NoteChoice<Id>>;
  /** The words that the list belongs to. */
  readonly near: Range;
  readonly onPick: (id: Id) => void;
  readonly onClose: () => void;
}

const STEPS: Readonly<Record<string, number | undefined>> = { ArrowDown: 1, ArrowUp: -1 };

function hasModifier(event: KeyboardEvent): boolean {
  return event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
}

/**
 * A list next to the text. The caret stays in the text, so typing goes on, and the arrow keys,
 * Enter and Escape work the list.
 */
export function NoteChoiceList<Id extends string>({
  label,
  choices,
  near,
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
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (hasModifier(event)) return;
      const step = STEPS[event.key];
      const isPick = event.key === "Enter" || event.key === "Tab";
      if (step === undefined && !isPick) return;
      if (choices.length === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (step === undefined && markedChoice !== undefined) onPick(markedChoice.id);
      else setMarked(choices.at((markedIndex + (step ?? 0)) % choices.length)?.id);
    };
    document.addEventListener("keydown", press, { capture: true });
    return () => document.removeEventListener("keydown", press, { capture: true });
  }, [choices, markedChoice, markedIndex, onClose, onPick]);
  return (
    <div
      ref={listRef}
      id={listId}
      role="listbox"
      aria-label={label}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      className="airdust-pop airdust-popover-enter absolute z-20 w-[264px] overflow-y-auto p-1.5"
    >
      {choices.map(({ id, label: name, icon: Icon, keys, startsGroup }) => (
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
              note={keys}
              picture={<Icon size={16} strokeWidth={1.7} />}
              isActive={id === markedChoice?.id}
              onPick={() => onPick(id)}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
