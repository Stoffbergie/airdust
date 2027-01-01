import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import type { ReactElement } from "react";

import { useDismissOnCover } from "../../ui/behaviour/dismissMenus.ts";
import { COMPOSER_POPOVER } from "../writing/editor/composerPopover.ts";
import type { EmojiChoice } from "./emojiChoices.ts";
import { EmojiPanel } from "./EmojiPanel.tsx";
import { rememberEmoji } from "./recentEmoji.ts";

/** Opens all emoji from a button, for a message or for a reaction, and closes after a pick. */
export function EmojiPicker(props: {
  readonly trigger: ReactElement;
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
  /** The account it is for. One of a Slack workspace also has its own emoji. */
  readonly accountId: string | undefined;
  readonly onPick: (choice: EmojiChoice) => void;
  /** Leaves out what the account does not take as a reaction. */
  readonly isForReaction?: boolean;
  /** What gets the keyboard back. The button does when this is left out. */
  readonly returnTo?: () => HTMLElement | null;
}) {
  useDismissOnCover(props.isOpen, () => props.onOpenChange(false));
  const handlePick = (choice: EmojiChoice) => {
    rememberEmoji(choice);
    props.onPick(choice);
    props.onOpenChange(false);
  };
  return (
    <Popover open={props.isOpen} onOpenChange={props.onOpenChange}>
      <PopoverTrigger render={props.trigger} />
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        aria-label="Emoji"
        finalFocus={props.returnTo ?? "auto"}
        onPaste={(event) => event.stopPropagation()}
        className={`flex h-[428px] max-h-(--available-height) w-[372px] flex-col overflow-hidden ${COMPOSER_POPOVER}`}
      >
        <EmojiPanel
          accountId={props.accountId}
          isForReaction={props.isForReaction === true}
          onPick={handlePick}
        />
      </PopoverContent>
    </Popover>
  );
}
