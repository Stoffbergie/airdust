import { OwnEmoji } from "../../ui/icons/own-emoji.tsx";
import type { EmojiChoice } from "./emojiChoices.ts";

const SIZES = {
  19: "size-[19px] text-[16px]",
  28: "size-7 text-[25px]",
  32: "size-8 text-[28px]",
};

/** An emoji or a workspace's own picture. `size` is its width in pixels. */
export function EmojiPicture(props: {
  readonly choice: EmojiChoice;
  readonly size: keyof typeof SIZES;
}) {
  const { text, name, ownerId } = props.choice;
  const className = SIZES[props.size];
  if (ownerId !== undefined) {
    return (
      <OwnEmoji key={`${ownerId} ${name}`} accountId={ownerId} name={name} className={className} />
    );
  }
  return (
    <span className={`flex items-center justify-center leading-none ${className}`}>{text}</span>
  );
}
