import type { ChatBodyBlock } from "@airdust/contracts";

const MOST_LARGE_EMOJI = 6;
const EMOJI = new RegExp(String.raw`\p{RGI_Emoji}|:([\p{L}\p{N}_+'\-]+):`, "gv");

/**
 * Whether a message is a few emoji and nothing else, those a workspace made itself included. A name
 * of which only a part is bold is not shown as an emoji.
 */
export function isOnlyEmoji(
  blocks: ReadonlyArray<ChatBodyBlock>,
  ownNames: ReadonlySet<string>,
): boolean {
  const [block, ...others] = blocks;
  if (block?.kind !== "text" || others.length > 0) return false;
  if (block.spans.some((span) => span.code === true || span.href !== undefined)) return false;
  const emoji = block.spans.flatMap((span) => [...span.text.matchAll(EMOJI)]);
  if (emoji.length === 0 || emoji.length > MOST_LARGE_EMOJI) return false;
  const isKnown = emoji.every(([, name]) => name === undefined || ownNames.has(name));
  return isKnown && block.spans.every((span) => span.text.replaceAll(EMOJI, "").trim() === "");
}
