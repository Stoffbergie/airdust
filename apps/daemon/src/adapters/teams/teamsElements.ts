import type { DefaultTreeAdapterMap } from "parse5";

type Element = DefaultTreeAdapterMap["element"];

const EMOJI_TYPE = "http://schema.skype.com/Emoji";
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const MEDIA_TAGS = new Set(["img", "video", "audio", "attachment"]);

/** What Teams calls an element that names a person. */
export const TEAMS_MENTION_TYPE = "http://schema.skype.com/Mention";

export function readAttribute(element: Element, name: string): string {
  return element.attrs.find((attribute) => attribute.name === name)?.value ?? "";
}

/** Whether an element only shows an emoji that can be written as text. */
export function isTeamsEmoji(element: Element): boolean {
  const isEmoji = readAttribute(element, "itemtype") === EMOJI_TYPE;
  return isEmoji && EMOJI_RE.test(readAttribute(element, "alt"));
}

/** Whether an element is a picture, a video or a voice message. */
export function isTeamsMedia(element: Element): boolean {
  return MEDIA_TAGS.has(element.tagName) && !isTeamsEmoji(element);
}
