import { Search } from "lucide-react";
import { Fragment, type KeyboardEvent, type ReactNode, type RefObject, useId, useRef } from "react";

import { isCaretAtEnd, type TypedStretch } from "../../lib/search/typedText.ts";

interface SearchFieldProps {
  readonly text: string;
  /** Before the text, what the search is kept to. */
  readonly scope?: ReactNode;
  readonly placeholder: string;
  readonly understood: ReadonlyArray<TypedStretch>;
  readonly completion: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly listId: string;
  /** What the keys do here, for a screen reader. */
  readonly keyHint: string;
  readonly selectedId: string | undefined;
  readonly onChangeText: (text: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

const TEXT_CLASS = "text-[17px] leading-[26px] font-medium tracking-[-0.01em]";

/** The typed text once more behind the field, to mark what was understood and finish a name. */
function UnderstoodText(props: Pick<SearchFieldProps, "text" | "understood" | "completion">) {
  const { text, understood, completion } = props;
  return (
    <>
      <span className="text-transparent">
        {understood.map(({ start, end }, index) => (
          <Fragment key={start}>
            {text.slice(understood[index - 1]?.end ?? 0, start)}
            <mark
              data-understood
              className="rounded-[4px] bg-soft-strong text-transparent shadow-[0_0_0_2px_var(--color-soft-strong)]"
            >
              {text.slice(start, end)}
            </mark>
          </Fragment>
        ))}
        {text.slice(understood.at(-1)?.end ?? 0)}
      </span>
      <span className="text-ink-faint">{completion}</span>
    </>
  );
}

/** The search field. Tab or the right arrow takes the rest of a name it offers. */
export function SearchField(props: SearchFieldProps) {
  const { text, completion, inputRef, onChangeText } = props;
  const hintId = useId();
  const behindRef = useRef<HTMLDivElement>(null);
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const behind = behindRef.current;
    const isCompletionVisible =
      behind === null || behind.scrollLeft + behind.clientWidth >= behind.scrollWidth - 1;
    const hasModifiers = event.altKey || event.metaKey || event.ctrlKey || event.shiftKey;
    const takesCompletion = !hasModifiers && (event.key === "ArrowRight" || event.key === "Tab");
    if (
      takesCompletion &&
      completion !== "" &&
      isCompletionVisible &&
      isCaretAtEnd(event.currentTarget)
    ) {
      event.preventDefault();
      onChangeText(`${text}${completion} `);
      return;
    }
    props.onKeyDown(event);
  };
  const keepBehindInPlace = () => {
    if (behindRef.current === null || inputRef.current === null) return;
    behindRef.current.scrollLeft = inputRef.current.scrollLeft;
  };

  return (
    <header className="flex h-[60px] shrink-0 items-center gap-[15px] px-[22px]">
      <Search size={18} strokeWidth={2} className="shrink-0 text-ink-muted" aria-hidden="true" />
      {props.scope}
      <div className="relative min-w-0 flex-1">
        <div
          ref={behindRef}
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-x-0.5 inset-y-0 overflow-hidden px-0.5 whitespace-pre ${TEXT_CLASS}`}
        >
          <UnderstoodText text={text} understood={props.understood} completion={completion} />
        </div>
        <input
          ref={inputRef}
          type="text"
          value={text}
          role="combobox"
          aria-label={props.placeholder}
          aria-expanded="true"
          aria-autocomplete="both"
          aria-describedby={hintId}
          aria-controls={props.listId}
          aria-activedescendant={props.selectedId}
          autoComplete="off"
          spellCheck={false}
          placeholder={props.placeholder}
          onChange={(event) => onChangeText(event.target.value)}
          onKeyDown={handleKeyDown}
          onScroll={keepBehindInPlace}
          className={`relative block w-full border-0 bg-transparent p-0 text-ink outline-none placeholder:font-normal placeholder:text-ink-muted focus-visible:outline-none ${TEXT_CLASS}`}
        />
        <span id={hintId} className="sr-only">
          {completion === "" && props.keyHint}
        </span>
        <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {completion !== "" ? `Suggestion: ${text}${completion}. Press Tab to complete.` : ""}
        </span>
      </div>
    </header>
  );
}
