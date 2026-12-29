import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";

import { readTypedRecipients } from "@airdust/shared/mailAddresses";

import type { Everyone } from "../../lib/newMessage/directory.ts";
import { findRecipients, listFirstRecipients } from "../../lib/newMessage/findRecipients.ts";
import { type Recipient, toMailRecipient } from "../../lib/newMessage/recipients.ts";
import { readPastedLine } from "../../lib/recipientInput.ts";
import type { SearchClock } from "../../lib/search/resultTime.ts";
import { RecipientRows } from "./RecipientRows.tsx";
import { WindowButtons } from "./WindowButtons.tsx";

/** Reads pasted addresses. A bare one, or a name, is typed text like any other. */
function readPastedPeople(event: ClipboardEvent): ReadonlyArray<Recipient> {
  const text = event.clipboardData
    .getData("text/plain")
    .split(/[\r\n]+/)
    .flatMap(readPastedLine)
    .join(", ");
  const entries = readTypedRecipients(text);
  const people = entries.flatMap(({ person }) =>
    person === undefined ? [] : [toMailRecipient({ name: person.name, email: person.address })],
  );
  const isBare = people.length === 1 && !text.includes("<");
  return !isBare && people.length === entries.length ? people : [];
}

function describeNothing(
  state: Everyone["state"],
  typed: string,
  isAdding: boolean,
): string | undefined {
  if (state === "failed") return "Could not load people. Close this and try again.";
  if (state === "loading") return undefined;
  if (typed.trim() !== "") return `Nobody found for “${typed.trim()}”`;
  return isAdding ? "Nobody else can get the same message" : "Nobody to write to yet";
}

/** Lists who was written with last until something is typed, and then who matches it. */
function useShownRecipients(
  recipients: ReadonlyArray<Recipient>,
  typed: string,
  takesAddresses: boolean,
): ReadonlyArray<Recipient> {
  return useMemo(
    () =>
      typed.trim() === ""
        ? listFirstRecipients(recipients)
        : findRecipients(recipients, typed, takesAddresses),
    [recipients, typed, takesAddresses],
  );
}

/** Follows the active person, also when the list around them changes. The first one until then. */
function useActiveRow(shown: ReadonlyArray<Recipient>) {
  const [activeKey, setActiveKey] = useState<string>();
  const index = shown.findIndex(({ key }) => key === activeKey);
  return {
    activeIndex: Math.max(0, index),
    activate: (next: number) => setActiveKey(next === 0 ? undefined : shown[next]?.key),
  };
}

/** Asks who a message is for, with the people written with last under the question. */
export function RecipientPicker(props: {
  readonly recipients: ReadonlyArray<Recipient>;
  readonly everyone: Everyone;
  /** Whether a new address can be added to who gets it. */
  readonly takesAddresses: boolean;
  readonly clock: SearchClock;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  /** Those who get it already, in front of the question. */
  readonly chosen?: ReactNode;
  readonly isAdding: boolean;
  /** Shown under the people until something is typed. */
  readonly below: ReactNode;
  readonly onPick: (people: ReadonlyArray<Recipient>) => void;
  readonly onRemoveLast: () => void;
  /** Called once somebody is being looked for by hand. */
  readonly onType: () => void;
  readonly onDiscard: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const { recipients, everyone, takesAddresses, inputRef, isAdding, onPick } = props;
  const listId = useId();
  const [typed, setTyped] = useState("");
  useLayoutEffect(() => inputRef.current?.focus(), [inputRef]);
  const isBlank = typed.trim() === "";
  const shown = useShownRecipients(recipients, typed, takesAddresses);
  const { activeIndex, activate } = useActiveRow(shown);
  const takeActive = () => {
    const active = shown[activeIndex];
    if (active !== undefined) onPick([active]);
  };
  const move = (step: number) => {
    if (shown.length > 0) activate((activeIndex + step + shown.length) % shown.length);
  };
  /** What each key does here, or nothing when the browser handles it. */
  const actions: Partial<Record<string, (() => void) | false>> = {
    ArrowDown: () => move(1),
    ArrowUp: () => move(-1),
    Enter: takeActive,
    Tab: !isBlank && shown.length > 0 && takeActive,
    Backspace: typed === "" && isAdding && props.onRemoveLast,
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const action = actions[event.key];
    if (!action || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat || event.key.startsWith("Arrow")) action();
  };
  const question = isAdding ? "Who else?" : "Who is it for?";
  const nothing = shown.length === 0 ? describeNothing(everyone.state, typed, isAdding) : undefined;
  return (
    <>
      <header className="flex min-h-[60px] shrink-0 items-center gap-2 py-3 pr-4 pl-[22px]">
        <div className="flex max-h-[148px] min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-y-auto">
          {props.chosen}
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            value={typed}
            aria-label={question}
            aria-expanded={shown.length > 0}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={
              shown.length > 0 ? `${listId}-${String(activeIndex)}` : undefined
            }
            autoComplete="off"
            spellCheck={false}
            placeholder={question}
            onChange={(event) => {
              setTyped(event.target.value);
              activate(0);
              props.onType();
            }}
            onKeyDown={handleKeyDown}
            onPaste={(event) => {
              const people = takesAddresses ? readPastedPeople(event) : [];
              if (people.length === 0) return;
              event.preventDefault();
              onPick(people);
            }}
            className="h-[34px] min-w-[120px] flex-1 border-0 bg-transparent p-0 text-[17px] font-medium tracking-[-0.01em] text-ink outline-none placeholder:font-normal placeholder:text-ink-muted focus-visible:outline-none"
          />
        </div>
        <WindowButtons onDiscard={props.onDiscard} onClose={props.onClose} />
      </header>
      <RecipientRows
        listId={listId}
        recipients={shown}
        everyone={everyone.recipients}
        activeIndex={activeIndex}
        clock={props.clock}
        onHover={activate}
        onPick={(recipient) => onPick([recipient])}
      />
      {nothing !== undefined && (
        <p role="status" className="px-[22px] pb-5 text-[14px] text-ink-muted">
          {nothing}
        </p>
      )}
      {isBlank && props.below}
    </>
  );
}
