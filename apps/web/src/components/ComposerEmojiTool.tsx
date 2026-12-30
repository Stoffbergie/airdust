import { SmilePlus } from "lucide-react";
import { memo, type RefObject, useState } from "react";

import { toEmojiSpan } from "../lib/emojiChoices.ts";
import { useKeptSelection } from "../lib/useKeptSelection.ts";
import { ComposerTool } from "./ComposerTool.tsx";
import { EmojiPicker } from "./EmojiPicker.tsx";

/** Writes an emoji where the cursor is. */
export const ComposerEmojiTool = memo(function ComposerEmojiTool(props: {
  readonly boxRef: RefObject<HTMLElement | null>;
  readonly accountId: string | undefined;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { keep, returnToText, write } = useKeptSelection(props.boxRef);
  const handleOpenChange = (next: boolean) => {
    if (next) keep();
    setIsOpen(next);
  };
  return (
    <EmojiPicker
      trigger={<ComposerTool label="Emoji" icon={SmilePlus} isActive={isOpen} />}
      isOpen={isOpen}
      onOpenChange={handleOpenChange}
      accountId={props.accountId}
      onPick={(choice) => write(toEmojiSpan(choice))}
      returnTo={returnToText}
    />
  );
});
