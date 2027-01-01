import { Popover, PopoverContent } from "@ui-sdk/react/popover";

import { useDismissOnCover } from "../../ui/behaviour/dismissMenus.ts";
import { HoverGlide } from "../../ui/hover-glide.tsx";
import { COMPOSER_POPOVER } from "../writing/editor/composerPopover.ts";
import { EmojiPicture } from "./EmojiPicture.tsx";
import type { EmojiMenu } from "./useEmojiMenu.ts";

/** The emoji found by the name that is typed. The text box says which of them is active. */
export function EmojiMenuList({ menu }: { readonly menu: EmojiMenu }) {
  const { listId, isOpen, choices, activeIndex, readPlace, onPoint, onChoose, onClose } = menu;
  useDismissOnCover(isOpen, onClose);
  return (
    <Popover open={isOpen} onOpenChange={(next) => (next ? undefined : onClose())}>
      <PopoverContent
        anchor={{ getBoundingClientRect: readPlace }}
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        initialFocus="none"
        finalFocus="none"
        aria-label="Emoji"
        className={`w-[236px] p-[5px] ${COMPOSER_POPOVER}`}
      >
        <div id={listId} role="listbox" aria-label="Emoji" className="relative isolate">
          <HoverGlide follows="active" className="rounded-[9px] bg-soft" />
          {choices.map((choice, index) => (
            <button
              key={choice.text}
              id={`${listId}-${String(index)}`}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => onPoint(index)}
              onClick={() => onChoose(choice)}
              className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-[11px] text-left text-[14px] font-medium text-ink"
            >
              <EmojiPicture choice={choice} size={19} />
              <span className="min-w-0 truncate">
                {choice.name.replaceAll("_", " ").toLowerCase()}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
