import { type ReactNode, useRef, useState } from "react";

import { PaneTitleInput } from "../../../ui/popups/pane-dialog.tsx";
import type { TextRange } from "../times/timeInText.ts";

const MARK_CLASS =
  "rounded-[5px] bg-[color-mix(in_oklab,var(--ev-work-dot)_15%,transparent)] text-transparent shadow-[0_0_0_2px_color-mix(in_oklab,var(--ev-work-dot)_15%,transparent)]";

function markWords(title: string, ranges: ReadonlyArray<TextRange>): Array<ReactNode> {
  const parts: Array<ReactNode> = [];
  let at = 0;
  for (const { from, to } of ranges.toSorted((a, b) => a.from - b.from)) {
    if (from < at) continue;
    parts.push(title.slice(at, from));
    parts.push(
      <mark key={from} className={MARK_CLASS}>
        {title.slice(from, to)}
      </mark>,
    );
    at = to;
  }
  return [...parts, title.slice(at)];
}

/** The big title. Words that say when it is or who comes are marked while they are typed. */
export function EventTitleField(props: {
  readonly title: string;
  readonly ranges: ReadonlyArray<TextRange>;
  readonly onType: (title: string) => void;
  readonly onSettle: () => void;
}) {
  const [isFocused, setIsFocused] = useState(false);
  const marks = useRef<HTMLDivElement>(null);
  return (
    <div className="relative shrink-0">
      <div
        ref={marks}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden text-[27px] leading-[34px] font-[650] tracking-[-0.024em] whitespace-pre text-transparent"
      >
        {markWords(props.title, props.ranges)}
      </div>
      <div className="relative">
        <PaneTitleInput
          type="text"
          aria-label="Event title"
          autoComplete="off"
          placeholder={isFocused ? "Lunch with Sanne tomorrow at 1" : "What’s happening?"}
          value={props.title}
          onChange={(event) => props.onType(event.target.value)}
          onScroll={({ currentTarget }) => {
            if (marks.current !== null) marks.current.scrollLeft = currentTarget.scrollLeft;
          }}
          onFocus={() => setIsFocused(true)}
          onBlur={() => {
            setIsFocused(false);
            props.onSettle();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            props.onSettle();
          }}
        />
      </div>
    </div>
  );
}
