import { memo } from "react";

import type { EmojiChoice, EmojiGroup } from "../lib/emojiChoices.ts";
import { EMOJI_COLUMNS } from "../lib/emojiGrid.ts";
import { EmojiPicture } from "./EmojiPicture.tsx";

const ROW_HEIGHT_PX = 43;

interface EmojiGridProps {
  readonly group: EmojiGroup;
  /** The place of its first emoji among all that are shown. */
  readonly start: number;
  /** Which emoji of this group the keyboard or the pointer is on, or -1. */
  readonly activeOffset: number;
  readonly idPrefix: string;
  readonly onPick: (choice: EmojiChoice) => void;
}

/** One group of emoji below its name. Each button carries its place in `data-index`. */
export const EmojiGrid = memo(function EmojiGrid(props: EmojiGridProps) {
  const { group, start, activeOffset, idPrefix } = props;
  const height = Math.ceil(group.choices.length / EMOJI_COLUMNS) * ROW_HEIGHT_PX;
  return (
    <section data-group={group.name} aria-label={group.name}>
      <h3 className="sticky top-0 z-[1] -mx-2.5 bg-[var(--sheet-canvas)] px-3.5 pt-2.5 pb-1.5 text-[12px] leading-4 font-semibold text-ink-muted">
        {group.name}
      </h3>
      <div
        className="grid grid-cols-8 [content-visibility:auto]"
        style={{ containIntrinsicHeight: `${String(height)}px` }}
      >
        {group.choices.map((choice, offset) => (
          <button
            key={`${choice.ownerId ?? ""} ${choice.text}`}
            id={`${idPrefix}-${String(start + offset)}`}
            type="button"
            role="option"
            aria-selected={offset === activeOffset}
            tabIndex={-1}
            data-index={start + offset}
            onClick={() => props.onPick(choice)}
            aria-label={choice.name}
            className={`flex h-[43px] cursor-pointer scroll-mt-9 scroll-mb-1 items-center justify-center overflow-hidden rounded-[9px] ${
              offset === activeOffset ? "bg-ink/9" : ""
            }`}
          >
            <EmojiPicture choice={choice} size={28} />
          </button>
        ))}
      </div>
    </section>
  );
});
