import type { useNewChat } from "../lib/useNewChat.ts";

type NewChatState = ReturnType<typeof useNewChat>;

function PromptHighlights(props: {
  readonly value: string;
  readonly marks: ReadonlyArray<readonly [number, number]>;
  readonly ghost: string;
}) {
  const parts: Array<{ readonly start: number; readonly text: string; readonly isMark: boolean }> =
    [];
  let offset = 0;
  for (const [start, end] of props.marks) {
    if (start < offset) continue;
    if (start > offset) {
      parts.push({ start: offset, text: props.value.slice(offset, start), isMark: false });
    }
    parts.push({ start, text: props.value.slice(start, end), isMark: true });
    offset = end;
  }
  if (offset < props.value.length) {
    parts.push({ start: offset, text: props.value.slice(offset), isMark: false });
  }
  return (
    <>
      {parts.map((part) =>
        part.isMark ? (
          <mark
            key={part.start}
            className="rounded-[5px] bg-[var(--prompt-mark)] text-transparent shadow-[0_0_0_2px_var(--prompt-mark)]"
          >
            {part.text}
          </mark>
        ) : (
          <span key={part.start}>{part.text}</span>
        ),
      )}
      {props.ghost.length > 0 && <span className="text-ink-muted">{props.ghost}</span>}
    </>
  );
}

/** Top recipient prompt input with highlight chips and accessible ghost completion. */
export function NewChatPromptHeader({
  state,
  listId,
}: {
  readonly state: NewChatState;
  readonly listId: string;
}) {
  const activeOptionId =
    state.activeIndex >= 0 && state.visibleChoices[state.activeIndex] !== undefined
      ? `${listId}-${String(state.activeIndex)}`
      : undefined;
  return (
    <div className="relative shrink-0">
      <div
        ref={state.mirrorRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden text-[27px] leading-[34px] font-[650] tracking-[-0.024em] whitespace-pre text-transparent"
      >
        <PromptHighlights
          value={state.prompt}
          marks={state.parsed.marks}
          ghost={state.parsed.ghost}
        />
      </div>
      <input
        ref={state.promptRef}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={state.visibleChoices.length > 0}
        aria-controls={listId}
        aria-activedescendant={activeOptionId}
        aria-label="People or a channel"
        value={state.prompt}
        placeholder={
          state.isPromptTouched ? "Ines, can you send the icons?" : "Who do you want to talk to?"
        }
        autoComplete="off"
        spellCheck={false}
        onPointerDown={() => state.setIsPromptTouched(true)}
        onBlur={() => state.setIsPromptTouched(false)}
        onScroll={(event) => state.onPromptScroll(event.currentTarget.scrollLeft)}
        onChange={(event) =>
          state.onPromptChange(event.currentTarget.value, event.currentTarget.selectionStart)
        }
        onSelect={(event) =>
          state.setCursorAtEnd(
            event.currentTarget.selectionStart === event.currentTarget.value.length,
          )
        }
        onKeyDown={state.onPromptKeyDown}
        className="relative block w-full border-0 bg-transparent p-0 text-[27px] leading-[34px] font-[650] tracking-[-0.024em] text-ink outline-none placeholder:text-[color-mix(in_oklab,var(--ink)_58%,transparent)] focus-visible:outline-none"
      />
    </div>
  );
}
